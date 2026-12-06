import { FormEvent, ReactNode, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { getSupabaseClient, isCloudModeEnabled } from "../../infrastructure/supabaseClient";
import { withTimeout } from "../../utils/withTimeout";
import { StartupPanel } from "../common/StartupPanel";

interface LoginGateProps {
  children: ReactNode;
}

export default function LoginGate({ children }: LoginGateProps) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!isCloudModeEnabled());
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [startupError, setStartupError] = useState("");
  const client = getSupabaseClient();

  useEffect(() => {
    if (!client) return;
    let mounted = true;
    setStartupError("");
    void withTimeout(client.auth.getSession(), 15000, "로그인 확인 시간이 초과되었습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.").then(({ data, error }) => {
      if (!mounted) return;
      if (error) throw error;
      setSession(data.session);
      setReady(true);
    }).catch((error) => {
      if (mounted) setStartupError(error instanceof Error ? error.message : "로그인 상태를 확인하지 못했습니다.");
    });
    const { data: listener } = client.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setStartupError("");
      setSession(nextSession);
      setReady(true);
    });
    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [client, attempt]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!client) return;
    setSubmitting(true);
    setMessage("");
    try {
      const { error } = await withTimeout(client.auth.signInWithPassword({ email, password }), 15000, "로그인 응답이 늦어지고 있습니다. 다시 시도해 주세요.");
      if (error) setMessage(error.message);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "로그인에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!client) return <>{children}</>;
  if (!ready) return <StartupPanel message={startupError || "로그인 상태를 확인하는 중입니다."} onRetry={startupError ? () => setAttempt((value) => value + 1) : undefined} />;
  if (session) return <>{children}</>;

  return (
    <div className="login-page">
      <form className="login-panel" onSubmit={onSubmit}>
        <p className="eyebrow">창동 틀밭관리 V2.7.0</p>
        <h1>로그인</h1>
        <label>
          이메일
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required />
        </label>
        <label>
          비밀번호
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
        </label>
        <button className="primary-button wide" type="submit" disabled={submitting}>
          {submitting ? "확인 중..." : "로그인"}
        </button>
        {message && <p className="form-error">{message}</p>}
      </form>
    </div>
  );
}
