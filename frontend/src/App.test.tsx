import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App, { isTodo, isTodoArray, normalizeTaskInput, type Todo } from './App';

describe('Todo type guards & input normalization', () => {
  it.each([
    [{ id: '1', task: 'Deploy ECS' }, true],
    [{ id: '2', task: 'Check ALB', createdAt: '2026-12-13', done: false }, true],
    [null, false],
    [{ id: 123, task: 'Invalid id' }, false],
    [{ id: '3' }, false],
  ])('isTodo(%j) -> %s', (input, expected) => {
    expect(isTodo(input)).toBe(expected);
  });

  it('isTodoArray が有効な配列のみ true を返すこと', () => {
    expect(isTodoArray([{ id: '1', task: 'Task A' }])).toBe(true);
    expect(isTodoArray([])).toBe(true);
    expect(isTodoArray([{ id: '1' }])).toBe(false);
    expect(isTodoArray('not-an-array')).toBe(false);
  });

  it('normalizeTaskInput が前後空白を除去し、空白のみの場合は null を返すこと', () => {
    expect(normalizeTaskInput('  Build Docker image  ')).toBe('Build Docker image');
    expect(normalizeTaskInput('')).toBeNull();
    expect(normalizeTaskInput('   \t\n  ')).toBeNull();
  });
});

describe('App component', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('初回マウント時に /api/todos からタスク一覧を取得して表示すること', async () => {
    const initialTodos: Todo[] = [
      { id: '1', task: 'Configure VPC' },
      { id: '2', task: 'Run Fargate service' },
    ];

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => initialTodos,
    });

    render(<App />);

    expect(await screen.findByText('Configure VPC')).toBeTruthy();
    expect(screen.getByText('Run Fargate service')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/todos');
  });

  it('タスクを入力して Add Task をクリックすると POST 後に一覧を再取得し入力欄がクリアされること', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [],
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({ id: '10', task: 'Verify health check' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [{ id: '10', task: 'Verify health check' }],
      });

    render(<App />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const input = screen.getByPlaceholderText('What needs to be done?') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '  Verify health check  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Task' }));

    expect(await screen.findByText('Verify health check')).toBeTruthy();
    expect(input.value).toBe('');
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/todos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'Verify health check' }),
    });
  });

  it('空文字またはスペースのみの入力では POST リクエストを送信しないこと', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => [],
    });

    render(<App />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const input = screen.getByPlaceholderText('What needs to be done?');
    fireEvent.change(input, { target: { value: '    ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Task' }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('API 取得エラー時にエラーアラートを表示すること', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
    });

    render(<App />);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Failed to load tasks');
    consoleSpy.mockRestore();
  });
});