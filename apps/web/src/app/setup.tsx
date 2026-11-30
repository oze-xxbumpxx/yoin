import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { RegistrationError } from "./registration";
import { detailClass, fieldClass, labelClass, newRequestId, Notice, PasskeyIcon, RegistrationScreen, requirePasskeySupport, useAction } from "./registration-screen";

export function Setup() {
  const account = useAccount();
  const navigate = useNavigate();
  const [stage, setStage] = useState<"verify" | "details" | "closed">("verify");
  const [passkeyCreated, setPasskeyCreated] = useState(false);
  const id = useRef<string | null>(null);
  const nextStage = useRef<HTMLHeadingElement | HTMLParagraphElement>(null);
  const action = useAction();
  useEffect(() => { nextStage.current?.focus(); }, [stage]);
  return (
    <RegistrationScreen
      title={stage === "details" ? "最初のオーナーになる" : "はじめの登録"}
      headingRef={stage === "details" ? (heading) => { if (heading) nextStage.current = heading; } : undefined}
      eyebrow={stage === "verify" ? "STEP 1 / 2" : stage === "details" ? "STEP 2 / 2" : undefined}
      description={stage === "verify" ? "最初のオーナーを作ります。配置のときに決めた、はじめの合言葉を入れてください。" : undefined}>
      {stage === "verify" && (
        <form method="post" className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          if (!account) return;
          const form = event.currentTarget;
          const phrase = String(new FormData(form).get("passphrase") ?? "");
          form.reset();
          void action.run(async () => {
            try {
              const { ownerExists } = await account.api.verifySetup(phrase);
              setStage(ownerExists ? "closed" : "details");
            } catch (error) {
              if (!(error instanceof RegistrationError) || error.code !== "forbidden") throw error;
              action.setMessage("合言葉が違います。");
            }
          });
        }}>
          <label className={labelClass}>はじめの合言葉<input name="passphrase" className={fieldClass} required type="password" autoComplete="off" aria-describedby="setup-attempts" aria-invalid={action.message === "合言葉が違います。"} /></label>
          <p id="setup-attempts" className={detailClass}>5回続けて間違えると、1時間は試せません。</p>
          <Notice message={action.message} />
          <Button className="w-full" type="submit" aria-busy={action.pending} disabled={!account || account.loading || action.pending}>確かめる</Button>
        </form>
      )}
      {stage === "details" && (
        <form method="post" className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          if (!account) return;
          const form = new FormData(event.currentTarget);
          void action.run(async () => {
            const groupName = String(form.get("groupName") ?? "").trim();
            const displayName = String(form.get("displayName") ?? "").trim();
            if (!groupName || !displayName) throw new RegistrationError(422, "invalid_input");
            id.current ??= newRequestId();
            if (!passkeyCreated) {
              requirePasskeySupport();
              await account.api.registerPasskey();
              setPasskeyCreated(true);
            }
            try {
              const { groupId } = await account.api.completeSetup({ groupId: id.current, groupName, displayName });
              await account.refresh();
              await navigate(`/groups/${encodeURIComponent(groupId)}`, { replace: true });
            } catch (error) {
              if (error instanceof RegistrationError && error.code === "setup_closed") setStage("closed");
              throw error;
            }
          });
        }}>
          <label className={labelClass}>グループ名<input name="groupName" className={fieldClass} required /></label>
          <label className={labelClass}>表示名<input name="displayName" className={fieldClass} required aria-describedby="setup-display-name" /></label>
          <p id="setup-display-name" className={detailClass}>グループの仲間に見える名前です。</p>
          {passkeyCreated && <p className="rounded-lg bg-accent-soft p-3 text-[13px]">パスキーは作成済みです。</p>}
          <Notice message={action.message} />
          <Button className="w-full" type="submit" aria-busy={action.pending} disabled={action.pending}>{passkeyCreated ? "登録を完了する" : <><PasskeyIcon />パスキーを登録して始める</>}</Button>
        </form>
      )}
      {stage === "closed" && (
        <>
          <p ref={(paragraph) => { nextStage.current = paragraph; }} tabIndex={-1} className="rounded-lg bg-secondary p-3 text-[13px] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">オーナーはすでに登録されています。</p>
          <Button asChild className="w-full"><Link to="/login">ログインへ</Link></Button>
        </>
      )}
    </RegistrationScreen>
  );
}
