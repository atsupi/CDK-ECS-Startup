import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { EcsFullStackStack } from '../lib/ecs-fullstack-stack';
import { vi, type MockInstance } from 'vitest';

describe('EcsFullStackStack', () => {
  let template: Template;
  let dummyAssetDir: string;
  let fromAssetSpy: MockInstance;

  beforeAll(() => {
    // テスト時に Docker ビルドを実行せず高速にテンプレート合成を行うためダミーアセットを参照
    dummyAssetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdk-ecs-test-'));
    fs.writeFileSync(path.join(dummyAssetDir, 'Dockerfile'), 'FROM scratch\n');

    fromAssetSpy = vi
      .spyOn(ecs.ContainerImage, 'fromAsset')
      .mockImplementation(
        () =>
          ecs.ContainerImage.fromRegistry(
            'public.ecr.aws/docker/library/alpine:latest'
          ) as unknown as ecs.AssetImage
      );
    const app = new cdk.App();
    const stack = new EcsFullStackStack(app, 'TestEcsFullStack', {
      env: { account: '123456789012', region: 'ap-northeast-1' },
    });
    template = Template.fromStack(stack);
  });

  afterAll(() => {
    fromAssetSpy.mockRestore();
    fs.rmSync(dummyAssetDir, { recursive: true, force: true });
  });

  describe('Network & Cost Optimization (VPC)', () => {
    it('VPC が作成され、コスト削減のため NAT Gateway が 0 台であること', () => {
      template.resourceCountIs('AWS::EC2::VPC', 1);
      template.resourceCountIs('AWS::EC2::NatGateway', 0);
      template.resourceCountIs('AWS::EC2::InternetGateway', 1);
    });

    it('2 AZ 構成の Public Subnet のみが作成されること', () => {
      template.resourceCountIs('AWS::EC2::Subnet', 2);
      template.allResourcesProperties('AWS::EC2::Subnet', {
        MapPublicIpOnLaunch: true,
      });
    });
  });

  describe('Database (DynamoDB)', () => {
    it('パーティションキー id (String) を持つ DynamoDB テーブルが作成されること', () => {
      template.hasResourceProperties('AWS::DynamoDB::Table', {
        KeySchema: [
          {
            AttributeName: 'id',
            KeyType: 'HASH',
          },
        ],
        AttributeDefinitions: [
          {
            AttributeName: 'id',
            AttributeType: 'S',
          },
        ],
      });
    });
  });

  describe('ECS Fargate Services & IAM Permissions', () => {
    it('ECS クラスター 1 つと Fargate サービス 2 つ（Backend / Frontend）が作成されること', () => {
      template.resourceCountIs('AWS::ECS::Cluster', 1);
      template.resourceCountIs('AWS::ECS::Service', 2);
    });

    it('NAT Gateway なし構成のため、両 Fargate サービスに Public IP が自動割り当てされること', () => {
      template.allResourcesProperties('AWS::ECS::Service', {
        LaunchType: 'FARGATE',
        NetworkConfiguration: {
          AwsvpcConfiguration: {
            AssignPublicIp: 'ENABLED',
          },
        },
      });
    });

    it('Backend タスク定義が 256 CPU / 512 MiB メモリ・ポート 3000 で構成されること', () => {
      template.hasResourceProperties('AWS::ECS::TaskDefinition', {
        Cpu: '256',
        Memory: '512',
        ContainerDefinitions: Match.arrayWith([
          Match.objectLike({
            Name: 'BackendContainer',
            PortMappings: [{ ContainerPort: 3000 }],
            Environment: Match.arrayWith([
              Match.objectLike({ Name: 'TABLE_NAME' }),
              { Name: 'REGION', Value: 'ap-northeast-1' },
            ]),
          }),
        ]),
      });
    });

    it('Backend タスクロールに DynamoDB テーブルへの読み書き権限が付与されること', () => {
      template.hasResourceProperties('AWS::IAM::Policy', {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Action: Match.arrayWith([
                'dynamodb:BatchGetItem',
                'dynamodb:GetItem',
                'dynamodb:PutItem',
                'dynamodb:UpdateItem',
                'dynamodb:DeleteItem',
              ]),
              Effect: 'Allow',
            }),
          ]),
        },
      });
    });

    it('Frontend タスク定義が 256 CPU / 512 MiB メモリ・ポート 8080 および CloudWatch Logs を持つこと', () => {
      template.hasResourceProperties('AWS::ECS::TaskDefinition', {
        Cpu: '256',
        Memory: '512',
        ContainerDefinitions: Match.arrayWith([
          Match.objectLike({
            Name: 'FrontendContainer',
            PortMappings: [{ ContainerPort: 8080 }],
            LogConfiguration: {
              LogDriver: 'awslogs',
              Options: Match.objectLike({
                'awslogs-stream-prefix': 'ecs',
              }),
            },
          }),
        ]),
      });

      template.hasResourceProperties('AWS::Logs::LogGroup', {
        LogGroupName: '/ecs/frontend-logs',
        RetentionInDays: 7,
      });
    });
  });

  describe('Application Load Balancer & Path-based Routing', () => {
    it('Internet-facing な ALB とポート 80 リスナーが作成されること', () => {
      template.hasResourceProperties('AWS::ElasticLoadBalancingV2::LoadBalancer', {
        Scheme: 'internet-facing',
        Type: 'application',
      });

      template.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
        Port: 80,
        Protocol: 'HTTP',
      });
    });

    it('/api/* パスを優先度 1 で Backend ターゲットグループ（ヘルスチェック /api/health）へルーティングすること', () => {
      template.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
        Priority: 1,
        Conditions: [
          {
            Field: 'path-pattern',
            PathPatternConfig: {
              Values: ['/api/*'],
            },
          },
        ],
      });

      template.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', {
        HealthCheckPath: '/api/health',
        TargetType: 'ip',
      });
    });

    it('Frontend ターゲットグループがポート 8080・ヘルスチェックパス / で作成されること', () => {
      template.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', {
        Port: 8080,
        HealthCheckPath: '/',
        TargetType: 'ip',
      });
    });

    it('CfnOutput に ALBURL が出力されること', () => {
      template.hasOutput('ALBURL', {
        Value: Match.anyValue(),
      });
    });
  });
});