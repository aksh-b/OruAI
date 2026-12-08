import { useEffect, useState } from 'react';
import { TextField } from '@/components/fields';
import { Disclosure } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { api, getApiKey, setApiKey, type AuthConfig } from './api';

/** Asks for an API key whenever the server answers 401. */
export function KeyDialog() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [hadKey, setHadKey] = useState(false);
  const [auth, setAuth] = useState<AuthConfig>();

  useEffect(() => {
    const ask = () => {
      setHadKey(!!getApiKey());
      setValue('');
      setOpen(true);
      api
        .authConfig()
        .then(setAuth)
        .catch(() => {});
    };
    window.addEventListener('oruai:unauthorized', ask);
    return () => window.removeEventListener('oruai:unauthorized', ask);
  }, []);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent showCloseButton={false} onInteractOutside={(e) => e.preventDefault()}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setApiKey(value);
            location.reload();
          }}
        >
          <DialogHeader>
            <DialogTitle>{hadKey ? 'That key was not accepted' : 'Sign in'}</DialogTitle>
            <DialogDescription>
              {auth?.oidc
              ? 'Sign in with your work account, or paste an access key. A key is kept in this browser only.'
              : 'This OruAI server is shared, so it needs an access key. Ask whoever runs it for one, and paste it here. It is kept in this browser only.'}
            </DialogDescription>
          </DialogHeader>
          {auth?.oidc && (
            <Button
              type="button"
              size="lg"
              onClick={() => location.assign(`/v1/auth/login?return_to=${encodeURIComponent('/' + location.hash)}`)}
            >
              {auth.label}
            </Button>
          )}
          <Disclosure summary="I run this server">
            <p className="text-sm text-muted-foreground">
              Make a key on the server with <code>oruai keys create --name me --scope admin</code> (in the repo:{' '}
              <code>scripts/oruai.sh keys create --name me --scope admin</code>). Opening the dashboard on the server's own computer, at{' '}
              <code>http://localhost</code>, signs you in automatically.
            </p>
          </Disclosure>
          <TextField label="Access key" placeholder="oruai_…" value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
          <DialogFooter>
            {hadKey && (
              <Button
                variant="ghost"
                type="button"
                onClick={() => {
                  setApiKey(null);
                  location.reload();
                }}
              >
                Forget saved key
              </Button>
            )}
            <Button type="submit" disabled={!value.trim().startsWith('oruai_')}>
              Continue
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
