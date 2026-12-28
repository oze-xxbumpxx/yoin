import "../src/install-error-log-redaction.ts";
import { defineMiddleware } from "void";

// Voidの認証は利用者のmiddlewareより先に動く。起動時に差し替えないと、認証の例外が生のまま記録に出る。
export default defineMiddleware(async (_c, next) => {
  await next();
});
