// "Does your AI account cache?": the visitor connects AI Wallet or signs in with OpenRouter, and runs the check on
// their own account. The results stay in the page.

import { AiConnect, visitorBrowser, walletInstallUrl } from '@tensorpass/aiconnect';
import type { ConnectionState } from '@tensorpass/aiconnect';
import { useEffect, useRef, useState } from 'react';
import { QUESTIONS, runCheck, verdictOf } from './check.ts';
import type { Call } from './check.ts';

// The model our probe tested through OpenRouter.
const OPENROUTER_MODEL = 'anthropic/claude-sonnet-5.6';
const client = new AiConnect({
  openRouterModel: OPENROUTER_MODEL,
  signInCallback: new URL('callback.html', document.baseURI).pathname,
});

const WAITING: Partial<Record<ConnectionState['status'], string>> = {
  checking: 'Looking for AI Wallet.',
  noWallet: 'AI Wallet was not found in this browser.',
  disconnected: 'AI Wallet found. It is not connected to this page yet.',
  connecting: 'Approve this site in the AI Wallet window.',
  signingIn: 'Finish the sign in in the OpenRouter window.',
};

function wordsOf(state: ConnectionState): string {
  if (state.status === 'connected') {
    return `Connected to ${state.providerName}, model ${state.model ?? 'not named'}.`;
  }
  if (state.status === 'error') {
    return `The wallet answered: ${state.message}`;
  }
  if (state.status === 'noWallet' && state.signInFailure) {
    return `The sign in did not finish: ${state.signInFailure.message}`;
  }
  return WAITING[state.status] ?? '';
}

const count = (value: number | null) => (value === null ? 'none' : value.toLocaleString('en-US'));

export function Check() {
  const [state, setState] = useState<ConnectionState>(client.state);
  const [calls, setCalls] = useState<Call[]>([]);
  const [run, setRun] = useState<'none' | 'running' | 'done'>('none');
  const [failure, setFailure] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => {
    setState(client.state);
    return client.subscribe(() => setState(client.state));
  }, []);

  const start = async () => {
    if (state.status !== 'connected') {
      return;
    }
    stop.current = new AbortController();
    setCalls([]);
    setFailure(null);
    setRun('running');
    try {
      await runCheck(state.session, (call) => setCalls((before) => [...before, call]), stop.current.signal);
    } catch (error) {
      setFailure(stop.current.signal.aborted ? 'You stopped it.' : `The account answered: ${error instanceof Error ? error.message : String(error)}.`);
    }
    setRun('done');
  };

  const verdict = run === 'done' ? verdictOf(calls, failure) : null;
  const running = run === 'running';
  const connected = state.status === 'connected';
  return (
    <section className="check" id="check">
      <h2>Does your AI account cache?</h2>
      <p>
        Run a {QUESTIONS.length}-question chat on your own account and read the token counts it reports. The run uses about
        9 calls, and your account pays for them.
      </p>
      <p>
        Nothing is sent to me or to a server of mine. The questions go to your own AI account, and the results stay on this
        page.
      </p>
      <p role="status" className="state">{wordsOf(state)}</p>
      <div className="actions">
        {connected && !running && <button type="button" onClick={start}>{run === 'done' ? 'Run it again' : 'Run the check on my account'}</button>}
        {running && <button type="button" onClick={() => stop.current?.abort()}>Stop</button>}
        {(state.status === 'disconnected' || state.status === 'error') && <button type="button" onClick={() => void client.connect()}>Connect AI Wallet</button>}
        {state.status === 'noWallet' && <a className="button" href={walletInstallUrl(visitorBrowser())}>Get AI Wallet</a>}
        {!connected && state.status !== 'checking' && <button type="button" className="second" onClick={() => void client.signIn('openrouter')}>Sign in with OpenRouter</button>}
        {connected && !running && (
          <button type="button" className="second" onClick={() => void (state.account ? client.signOut() : client.disconnect())}>
            {state.account ? 'Sign out' : 'Disconnect'}
          </button>
        )}
      </div>
      {!connected && <p className="note">OpenRouter answers with Claude Sonnet 5.6 here and uses your credit. AI Wallet answers with the account and the model you picked in it.</p>}

      {(calls.length > 0 || verdict) && (
        <div className="outcome">
          <div role="status">
            {verdict ? <><h3>{verdict.title}</h3><p>{verdict.text}</p></> : <p>Running question {calls.at(-1)?.question ?? 1} of {QUESTIONS.length}. Keep this page open.</p>}
          </div>
          {calls.length > 0 && (
            <div className="scroll" tabIndex={0} role="group" aria-label="Token counts of each call">
              <table>
                <thead><tr><th>Question</th><th>Model</th><th>Input tokens</th><th>From cache</th><th>Output</th></tr></thead>
                <tbody>
                  {calls.map((call, index) => (
                    <tr key={index}><td>{call.question}</td><td>{call.model}</td><td>{count(call.input)}</td><td>{count(call.cached)}</td><td>{count(call.output)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
