import { Link } from 'react-router';
import { api, unwrap } from '../api/client';
import { sessionStore } from '../auth/session';
import { Button } from '../components/Button';
import { TextField } from '../components/Field';
import { useTitle } from '../components/PageHeader';
import { FormError } from '../components/States';
import { useForm } from '../lib/useForm';
import { email, required } from '../lib/validation';
import { AuthFrame } from './auth/AuthFrame';
import { DemoEntry } from './auth/DemoEntry';
import { useSignedInRedirect } from './auth/useSignedInRedirect';

export function LoginPage() {
  useTitle('Sign in');
  const { expired } = useSignedInRedirect();
  const form = useForm({
    initial: { email: '', password: '' },
    checks: { email, password: required('Password') },
    submit: async (values) => {
      const body = { email: values.email.trim(), password: values.password };
      sessionStore.start(await unwrap(api.POST('/auth/login', { body })));
    },
  });
  return (
    <AuthFrame>
      <h1>Sign in</h1>
      {expired && <p className="notice">Your session has ended. Sign in again to continue.</p>}
      <DemoEntry />
      <form onSubmit={(event) => void form.onSubmit(event)} noValidate>
        <FormError error={form.failure} />
        <TextField label="Email" type="email" autoComplete="email" {...form.field('email')} />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          {...form.field('password')}
        />
        <Button type="submit" busy={form.busy}>
          Sign in
        </Button>
      </form>
      <p>
        New here? <Link to="/signup">Create a workspace</Link>
      </p>
    </AuthFrame>
  );
}
