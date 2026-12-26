import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "../components/ui/button";
import { ConcertArtEntryHeader } from "../components/ui/concert-art";
import { useAccount } from "./account-provider";
import { RegistrationError } from "./registration";
import { ActionProgress, detailClass, fieldClass, labelClass, newRequestId, Notice, PasskeyIcon, RegistrationScreen, requirePasskeySupport, useAction } from "./registration-screen";

function groupNameTooLong(value: string) {
  return Array.from(value).length > 50;
}

export function Setup() {
  const account = useAccount();
  const navigate = useNavigate();
  const [stage, setStage] = useState<"verify" | "details" | "recover" | "closed">("verify");
  const [passkeyCreated, setPasskeyCreated] = useState(false);
  const id = useRef<string | null>(null);
  const nextStage = useRef<HTMLHeadingElement | HTMLParagraphElement>(null);
  const action = useAction();
  useEffect(() => { nextStage.current?.focus(); }, [stage]);
  const title = stage === "details" ? "最初のオーナーになる" : stage === "recover" ? "オーナーを戻す" : "はじめの登録";
  const eyebrow = stage === "verify" ? "STEP 1 / 2" : stage === "details" ? "STEP 2 / 2" : undefined;
  const description = stage === "verify" ? "最初のオーナーを作ります。アプリを用意したときに決めた合言葉を入れてください。" : undefined;
  return (
    <RegistrationScreen
      title={title}
      header={<ConcertArtEntryHeader title={title} headingRef={(heading) => { nextStage.current = heading; }} eyebrow={eyebrow} description={description} />}>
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
              setStage(ownerExists ? "recover" : "details");
            } catch (error) {
              if (!(error instanceof RegistrationError) || error.code !== "forbidden") throw error;
              action.setMessage("合言葉が違います。");
            }
          });
        }}>
          <label className={labelClass}>はじめの合言葉<input name="passphrase" className={fieldClass} required type="password" autoComplete="off" aria-describedby="setup-attempts" aria-invalid={action.message === "合言葉が違います。"} /></label>
          <p id="setup-attempts" className={detailClass}>5回続けて間違えると、1時間は試せません。</p>
          <Notice message={action.message} />
          <Button className="w-full" type="submit" aria-busy={action.pending} disabled={!account || account.loading || action.pending}>{action.pending ? <ActionProgress>確かめています</ActionProgress> : "確かめる"}</Button>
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
            if (!groupName || !displayName || groupNameTooLong(groupName)) throw new RegistrationError(422, "invalid_input");
            id.current ??= newRequestId();
            let groupId: string;
            let created = passkeyCreated;
            try {
              if (!created) {
                requirePasskeySupport();
                await account.api.registerPasskey();
                created = true;
                setPasskeyCreated(true);
              }
              ({ groupId } = await account.api.completeSetup({ groupId: id.current, groupName, displayName }));
            } catch (error) {
              if (error instanceof RegistrationError && error.code === "setup_closed") setStage("closed");
              if (error instanceof RegistrationError && error.status === 403 && error.code === "forbidden") {
                if (created) await account.signOut();
                id.current = null;
                setPasskeyCreated(false);
                setStage("verify");
                action.setMessage("もう一度、はじめの合言葉を確かめてください。");
                return;
              }
              throw error;
            }
            if (await account.refresh() === null) return;
            await navigate(`/groups/${encodeURIComponent(groupId)}`, { replace: true });
          });
        }}>
          <label className={labelClass}>グループ名<input name="groupName" className={fieldClass} required /></label>
          <label className={labelClass}>表示名<input name="displayName" className={fieldClass} required aria-describedby="setup-display-name" /></label>
          <p id="setup-display-name" className={detailClass}>グループの仲間に見える名前です。</p>
          {passkeyCreated && <p className="rounded-lg bg-accent-soft p-3 text-[13px]">パスキーは作成済みです。</p>}
          <Notice message={action.message} />
          <Button className="w-full" type="submit" aria-busy={action.pending} disabled={action.pending}>{action.pending ? <ActionProgress>登録しています</ActionProgress> : passkeyCreated ? "登録を完了する" : <><PasskeyIcon />パスキーを登録して始める</>}</Button>
        </form>
      )}
      {stage === "recover" && (
        <div className="space-y-4">
          <p className="rounded-lg bg-secondary p-3 text-[13px]">オーナーはすでに登録されています。新しいパスキーを登録すると、古いパスキーと他の端末のログインは使えなくなります。</p>
          <Notice message={action.message} />
          <Button className="w-full" type="button" aria-busy={action.pending} disabled={!account || account.loading || action.pending} onClick={() => {
            if (!account) return;
            void action.run(async () => {
              requirePasskeySupport();
              try {
                await account.api.registerPasskey();
              } catch (error) {
                const result = await account.api.recoverOwner().catch(() => ({ recovered: false }));
                if (!result.recovered) throw error;
              }
              if (await account.refresh() === null) return;
              const groups = await account.api.groups();
              const group = groups.find((item) => item.kind === "shared");
              await navigate(group ? `/groups/${encodeURIComponent(group.id)}` : "/login", { replace: true });
            });
          }}>{action.pending ? <ActionProgress>パスキーを登録しています</ActionProgress> : <><PasskeyIcon />新しいパスキーで戻る</>}</Button>
        </div>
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
