import "../styles/app.css";
import "../styles/press-feedback.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import { AccountProvider } from "./account-provider";
import { appRoutes } from "./routes";
import { createSessionStore } from "./session";
import { installPressFeedback } from "../press-feedback";
import { registerServiceWorker } from "../service-worker-registration";
import { SessionProvider } from "./session-provider";

const root = document.getElementById("root");
if (root === null) throw new Error("Missing app root");

registerServiceWorker();
installPressFeedback(document);

const router = createBrowserRouter(appRoutes);
const sessionStore = createSessionStore();

createRoot(root).render(
  <StrictMode>
    <AccountProvider store={sessionStore}>
      <SessionProvider store={sessionStore}>
        <RouterProvider router={router} />
      </SessionProvider>
    </AccountProvider>
  </StrictMode>,
);
