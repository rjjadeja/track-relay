import { Link } from 'react-router';
import { api, unwrap } from '../api/client';
import { sessionStore } from '../auth/session';
import { Button } from '../components/Button';
import { TextField } from '../components/Field';
import { useTitle } from '../components/PageHeader';
import { FormError } from '../components/States';
import { useForm } from '../lib/useForm';
import { email, lengthBetween, password } from '../lib/validation';
import { AuthFrame } from './auth/AuthFrame';
import { useSignedInRedirect } from './auth/useSignedInRedirect';

export function SignupPage() {
  useTitle('Create a workspace');
  useSignedInRedirect();
  const form = useForm({
    initial: { workspaceName: '', name: '', email: '', password: '' },
    checks: {
      workspaceName: lengthBetween('Workspace name', 2, 120),
      name: lengthBetween('Your name', 2, 120),
      email,
      password,
    },
    submit: async (values) => {
      const body = {
        workspaceName: values.workspaceName.trim(),
        name: values.name.trim(),
        email: values.email.trim(),
        password: values.password,
      };
      sessionStore.start(await unwrap(api.POST('/auth/signup', { body })));
    },
  });
  return (
    <AuthFrame>
      <h1>Create a workspace</h1>
      <p>You become its owner and can add members later. The simulator is ready from the start.</p>
      <form onSubmit={(event) => void form.onSubmit(event)} noValidate>
        <FormError error={form.failure} />
        <TextField
          label="Workspace name"
          autoComplete="organization"
          {...form.field('workspaceName')}
        />
        <TextField label="Your name" autoComplete="name" {...form.field('name')} />
        <TextField label="Email" type="email" autoComplete="email" {...form.field('email')} />
        <TextField
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="At least 10 characters."
          {...form.field('password')}
        />
        <Button type="submit" look="primary" busy={form.busy}>
          Create workspace
        </Button>
      </form>
      <p>
        Already have one? <Link to="/login">Sign in</Link>
      </p>
    </AuthFrame>
  );
}
