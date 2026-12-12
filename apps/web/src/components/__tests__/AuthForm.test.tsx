import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@/lib/api';

const { mockPush, mockReplace, mockRefresh, mockApi } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockReplace: vi.fn(),
  mockRefresh: vi.fn(),
  mockApi: {
    auth: {
      login: vi.fn(),
      signup: vi.fn(),
      logout: vi.fn(),
      me: vi.fn(),
    },
  },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    refresh: mockRefresh,
  }),
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: mockApi,
  };
});

import { AuthForm } from '../AuthForm';

describe('AuthForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.auth.me.mockRejectedValue(
      new ApiClientError(401, { error: 'Authentication required', code: 'AUTH_REQUIRED' })
    );
  });

  afterEach(() => {
    cleanup();
  });

  it('redirects to / if user is already authenticated', async () => {
    mockApi.auth.me.mockResolvedValue({
      user: { id: 'u1', email: 'alice@example.com', createdAt: '2026-01-01T00:00:00.000Z' },
      quotas: { docsUsed: 0, docsLimit: 20, messagesToday: 0, messagesDailyLimit: 100 },
    });

    render(<AuthForm mode="login" />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/');
    });
  });

  it('shows client-side validation errors for invalid signup input', async () => {
    render(<AuthForm mode="signup" />);

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'not-an-email' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'onlyletters' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));

    expect(await screen.findByText('Enter a valid email address')).toBeTruthy();
    expect(
      screen.getByText('Password must include at least one letter and one number or symbol')
    ).toBeTruthy();
    expect(mockApi.auth.signup).not.toHaveBeenCalled();
  });

  it('submits login and navigates to / on success', async () => {
    mockApi.auth.login.mockResolvedValue({
      user: { id: 'u1', email: 'alice@example.com', createdAt: '2026-01-01T00:00:00.000Z' },
    });

    render(<AuthForm mode="login" />);

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: '  Alice@Example.com ' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'Password123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(mockApi.auth.login).toHaveBeenCalledWith({
        email: 'alice@example.com',
        password: 'Password123!',
      });
      expect(mockPush).toHaveBeenCalledWith('/');
      expect(mockRefresh).toHaveBeenCalled();
    });
  });

  it('maps 409 EMAIL_ALREADY_EXISTS to both email field error and alert banner', async () => {
    mockApi.auth.signup.mockRejectedValue(
      new ApiClientError(409, {
        error: 'An account with this email already exists',
        code: 'EMAIL_ALREADY_EXISTS',
      })
    );

    render(<AuthForm mode="signup" />);

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'alice@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'Password123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));

    const alerts = await screen.findAllByRole('alert');
    expect(alerts).toHaveLength(2);
    expect(
      alerts.every(
        (el) => el.textContent === 'An account with this email already exists'
      )
    ).toBe(true);
    expect(screen.getByLabelText('Email').getAttribute('aria-invalid')).toBe(
      'true'
    );
  });

  it('toggles password visibility', () => {
    render(<AuthForm mode="login" />);

    const passwordInput = screen.getByLabelText('Password') as HTMLInputElement;
    expect(passwordInput.type).toBe('password');

    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(passwordInput.type).toBe('text');

    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(passwordInput.type).toBe('password');
  });
});
