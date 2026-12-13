import { useCallback, useEffect, useState } from 'react';

export interface Todo {
  id: string;
  task: string;
  createdAt?: string;
  done?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isTodo(value: unknown): value is Todo {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.task === 'string' &&
    (value.createdAt === undefined || typeof value.createdAt === 'string') &&
    (value.done === undefined || typeof value.done === 'boolean')
  );
}

export function isTodoArray(value: unknown): value is Todo[] {
  return Array.isArray(value) && value.every(isTodo);
}

export function normalizeTaskInput(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function App() {
  const [todos, setTodos] = useState<Todo[]>([]);
  const [task, setTask] = useState('');
  const [error, setError] = useState<string | null>(null);

  const fetchTodos = useCallback(async () => {
    try {
      const res = await fetch('/api/todos');
      if (!res.ok) {
        throw new Error(`Failed to fetch todos (${res.status})`);
      }
      const data: unknown = await res.json();
      if (!isTodoArray(data)) {
        throw new Error('Invalid todo list response');
      }
      setTodos(data);
      setError(null);
    } catch (e) {
      console.error('Failed to fetch todos', e);
      setError('Failed to load tasks');
    }
  }, []);

  const addTodo = async () => {
    const normalized = normalizeTaskInput(task);
    if (!normalized) return;

    try {
      const res = await fetch('/api/todos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task: normalized }),
      });
      if (!res.ok) {
        throw new Error(`Failed to add todo (${res.status})`);
      }
      setTask('');
      setError(null);
      await fetchTodos();
    } catch (e) {
      console.error('Failed to add todo', e);
      setError('Failed to add task');
    }
  };

  useEffect(() => {
    void fetchTodos();
  }, [fetchTodos]);

  return (
    <div style={{ padding: '20px', fontFamily: 'sans-serif' }}>
      <h1>ECS ToDo App</h1>
      <input
        value={task}
        onChange={(e) => setTask(e.target.value)}
        placeholder="What needs to be done?"
      />
      <button type="button" onClick={() => void addTodo()}>
        Add Task
      </button>
      {error && (
        <p role="alert" style={{ color: '#d32f2f' }}>
          {error}
        </p>
      )}
      <ul>
        {todos.map((todo) => (
          <li key={todo.id}>{todo.task}</li>
        ))}
      </ul>
    </div>
  );
}

export default App;