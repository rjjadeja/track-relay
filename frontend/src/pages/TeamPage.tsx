import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, unwrap } from '../api/client';
import { toApiError } from '../api/errors';
import { queries, useAction } from '../api/queries';
import type { Role, User } from '../api/types';
import { sessionStore } from '../auth/session';
import { useAccount } from '../auth/useSession';
import { Button } from '../components/Button';
import { ConfirmDialog, Dialog } from '../components/Dialog';
import { Choice, TextField } from '../components/Field';
import { PageHeader } from '../components/PageHeader';
import { Pager } from '../components/Pager';
import { EmptyState, FormError, QueryView, RowsLoading } from '../components/States';
import { DateTime } from '../components/Time';
import { toast } from '../components/toast';
import { ROLE } from '../lib/status';
import { useForm } from '../lib/useForm';
import { usePager } from '../lib/usePager';
import { email, lengthBetween, password, required } from '../lib/validation';

const ROLES = (Object.keys(ROLE) as Role[]).map((value) => ({ value, ...ROLE[value] }));

function AddMemberDialog({ onClose }: { onClose: () => void }) {
  const [role, setRole] = useState<Role>('OPERATOR');
  const create = useAction(
    (body: { name: string; email: string; password: string; role: Role }) =>
      unwrap(api.POST('/users', { body })),
    ['users'],
  );
  const form = useForm({
    initial: { name: '', email: '', password: '' },
    checks: { name: lengthBetween('Name', 2, 120), email, password },
    submit: async (values) => {
      const added = await create.mutateAsync({
        name: values.name.trim(),
        email: values.email.trim(),
        password: values.password,
        role,
      });
      toast(`${added.name} can sign in now`);
      onClose();
    },
  });
  return (
    <Dialog title="Add member" onClose={onClose}>
      <form onSubmit={(event) => void form.onSubmit(event)} noValidate>
        <FormError error={form.failure} />
        <TextField label="Name" autoComplete="off" {...form.field('name')} />
        <TextField label="Email" type="email" autoComplete="off" {...form.field('email')} />
        <TextField
          label="First password"
          type="password"
          autoComplete="new-password"
          hint="At least 10 characters. No email is sent, so pass it on yourself."
          {...form.field('password')}
        />
        <Choice legend="Role" name="role" value={role} options={ROLES} onValue={setRole} />
        <footer className="dialog-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" look="primary" busy={form.busy}>
            Add member
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}

function RoleSelect({ member, disabled }: { member: User; disabled: boolean }) {
  const update = useAction(
    (role: Role) =>
      unwrap(api.PATCH('/users/{id}', { params: { path: { id: member.id } }, body: { role } })),
    ['users'],
  );
  return (
    <select
      aria-label={`Role of ${member.name}`}
      value={update.isPending ? update.variables : member.role}
      disabled={disabled || update.isPending}
      onChange={(event) => {
        update.mutate(event.target.value as Role, {
          onSuccess: () => {
            toast('Role changed');
          },
          onError: (error) => {
            toast(toApiError(error).detail, 'problem');
          },
        });
      }}
    >
      {ROLES.map(({ value, label }) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );
}

function Members({ demo }: { demo: boolean }) {
  const { user } = useAccount();
  const pager = usePager('users');
  const users = useQuery(queries.users(pager.cursor, true));
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<User | null>(null);
  const remove = useAction(
    (id: string) => unwrap(api.DELETE('/users/{id}', { params: { path: { id } } })),
    ['users'],
  );
  return (
    <section className="panel" aria-labelledby="members-title">
      <header>
        <h2 id="members-title">Members</h2>
        {demo ? (
          <p>The demo has one fixed member</p>
        ) : (
          <Button
            small
            icon="plus"
            onClick={() => {
              setAdding(true);
            }}
          >
            Add member
          </Button>
        )}
      </header>
      <QueryView query={users} loading={<RowsLoading rows={3} />}>
        {({ data, page }) => (
          <>
            <div className="table-scroll">
              <table className="data stack">
                <caption className="visually-hidden">Members of this workspace</caption>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Role</th>
                    <th scope="col">Added</th>
                    <th scope="col">
                      <span className="visually-hidden">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((member) => (
                    <tr key={member.id}>
                      <th scope="row">
                        <span className="two-line">
                          <span>
                            {member.name}
                            {member.id === user.id && ' (you)'}
                          </span>
                          <small>{member.email}</small>
                        </span>
                      </th>
                      <td data-label="Role">
                        <RoleSelect member={member} disabled={demo || member.id === user.id} />
                      </td>
                      <td data-label="Added">
                        <DateTime iso={member.createdAt} />
                      </td>
                      <td className="row-action">
                        {member.id !== user.id && !demo && (
                          <Button
                            small
                            aria-label={`Remove ${member.name}`}
                            onClick={() => {
                              setRemoving(member);
                            }}
                          >
                            Remove
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} pager={pager} count={data.length} />
          </>
        )}
      </QueryView>
      {adding && (
        <AddMemberDialog
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.name}?`}
          confirmLabel="Remove member"
          onConfirm={async () => {
            await remove.mutateAsync(removing.id);
            toast('Member removed');
          }}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <p>They lose access with their next click. Their corrections and shipments stay.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

function PasswordForm() {
  const { user } = useAccount();
  const form = useForm({
    initial: { currentPassword: '', newPassword: '' },
    checks: { currentPassword: required('Current password'), newPassword: password },
    submit: async (values) => {
      await unwrap(api.POST('/me/password', { body: values }));
      // The change ended every session of this user, so this tab starts a new one.
      try {
        const body = { email: user.email, password: values.newPassword };
        sessionStore.start(await unwrap(api.POST('/auth/login', { body })));
      } catch {
        sessionStore.clear(false);
      }
      form.setValue('currentPassword', '');
      form.setValue('newPassword', '');
      toast('Password changed. Other devices are signed out.');
    },
  });
  return (
    <form className="panel-body" onSubmit={(event) => void form.onSubmit(event)} noValidate>
      <FormError error={form.failure} />
      <TextField
        label="Current password"
        type="password"
        autoComplete="current-password"
        {...form.field('currentPassword')}
      />
      <TextField
        label="New password"
        type="password"
        autoComplete="new-password"
        hint="At least 10 characters. Signs out your other devices."
        {...form.field('newPassword')}
      />
      <Button type="submit" busy={form.busy}>
        Change password
      </Button>
    </form>
  );
}

export function TeamPage() {
  const { can, tenant } = useAccount();
  return (
    <>
      <PageHeader title="Team and password" />
      <div className="team-grid">
        {can('members.manage') ? (
          <Members demo={tenant.isDemo} />
        ) : (
          <section className="panel">
            <EmptyState title="Only owners see the members">
              <p>Ask an owner to add people or to change your role.</p>
            </EmptyState>
          </section>
        )}
        <section className="panel" aria-labelledby="password-title">
          <header>
            <h2 id="password-title">Your password</h2>
          </header>
          {tenant.isDemo ? (
            <p className="panel-body">
              The demo account is shared, so its password cannot be changed.
            </p>
          ) : (
            <PasswordForm />
          )}
        </section>
      </div>
    </>
  );
}
