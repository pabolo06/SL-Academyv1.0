import { fireEvent, render, screen } from '@testing-library/react';
import { LoginForm } from '@/app/login/LoginForm';

jest.mock('@/app/login/useAuthFlow', () => {
  const { z } = jest.requireActual('zod');
  return {
    loginSchema: z.object({
      email: z.string().email('Email inválido'),
      password: z.string().min(8, 'Senha deve ter no mínimo 8 caracteres'),
    }),
  };
});

describe('LoginForm validation', () => {
  it('shows validation issues and does not submit invalid credentials', () => {
    const onSubmit = jest.fn();
    const { container } = render(<LoginForm loading={false} onSubmit={onSubmit} />);

    fireEvent.change(screen.getByPlaceholderText('john.doe@hospital.com'), {
      target: { value: 'invalid' },
    });
    fireEvent.change(container.querySelector('input[type="password"]')!, {
      target: { value: 'short' },
    });
    fireEvent.submit(container.querySelector('form')!);

    expect(screen.getByText('Email inválido')).toBeInTheDocument();
    expect(screen.getByText('Senha deve ter no mínimo 8 caracteres')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits validated credentials', () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    const { container } = render(<LoginForm loading={false} onSubmit={onSubmit} />);

    fireEvent.change(screen.getByPlaceholderText('john.doe@hospital.com'), {
      target: { value: 'doctor@example.invalid' },
    });
    fireEvent.change(container.querySelector('input[type="password"]')!, {
      target: { value: 'synthetic-test-password' },
    });
    fireEvent.submit(container.querySelector('form')!);

    expect(onSubmit).toHaveBeenCalledWith({
      email: 'doctor@example.invalid',
      password: 'synthetic-test-password',
    });
  });
});
