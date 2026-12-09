import type { CDPSession, Page } from "@playwright/test";

export type VirtualAuthenticator = {
  client: CDPSession;
  authenticatorId: string;
};

export async function addVirtualAuthenticator(page: Page): Promise<VirtualAuthenticator> {
  const client = await page.context().newCDPSession(page);
  await client.send("WebAuthn.enable", { enableUI: false });
  const result = await client.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      ctap2Version: "ctap2_1",
      automaticPresenceSimulation: true,
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
    },
  });
  return { client, authenticatorId: result.authenticatorId };
}

export async function removeVirtualAuthenticator(authenticator: VirtualAuthenticator): Promise<void> {
  await authenticator.client.send("WebAuthn.removeVirtualAuthenticator", {
    authenticatorId: authenticator.authenticatorId,
  });
}

export async function virtualCredentials(authenticator: VirtualAuthenticator) {
  const result = await authenticator.client.send("WebAuthn.getCredentials", {
    authenticatorId: authenticator.authenticatorId,
  });
  return result.credentials;
}

export async function addVirtualCredential(
  authenticator: VirtualAuthenticator,
  credential: Awaited<ReturnType<typeof virtualCredentials>>[number],
): Promise<void> {
  await authenticator.client.send("WebAuthn.addCredential", {
    authenticatorId: authenticator.authenticatorId,
    credential,
  });
}
