import "@silverbulletmd/silverbullet/lib/native_fetch";
import { editor } from "@silverbulletmd/silverbullet/syscalls";

type Result = {
  rank: number;
  title: string;
  url: string;
};

const relay = "http://127.0.0.1:43812/search";

const statusMessages: Record<number, string> = {
  401: "Desearch authentication failed. Check the API key on the relay.",
  429: "Desearch rate limit reached. Try again later.",
  502: "Desearch returned an invalid response or is unavailable.",
  503: "The Desearch relay is busy. Try again later.",
  504: "Desearch search timed out.",
};

function markdownLink(result: Result): string {
  const label = result.title.replace(/[!-/:-@\[-`{-~]/g, "\\$&");
  const destination = result.url.replace(/</g, "%3C").replace(/>/g, "%3E");
  // Autolinks keep entity-like URL text literal in both readers.
  if (/&(?:[A-Za-z][A-Za-z0-9]{1,31}|#[0-9]{1,7}|#[xX][0-9A-Fa-f]{1,6});/.test(destination)) {
    return `- ${label} (<${destination}>)`;
  }
  return `- [${label}](<${destination}>)`;
}

export async function search(): Promise<void> {
  const page = await editor.getCurrentPage();
  const input = await editor.prompt("Search the web with Desearch");
  if (input == null) {
    await editor.flashNotification("Desearch search cancelled.");
    return;
  }

  const query = input.trim();
  if (query.length === 0 || query.length > 500) {
    await editor.flashNotification("Enter a search query of 1 to 500 characters.", "error");
    return;
  }

  let results: Result[];
  try {
    const response = await nativeFetch(relay, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      await editor.flashNotification(
        statusMessages[response.status] ?? "The Desearch relay rejected the request.",
        "error",
      );
      return;
    }
    ({ results } = await response.json());
  } catch (error) {
    await editor.flashNotification(
      error instanceof DOMException && error.name === "TimeoutError"
        ? statusMessages[504]
        : "Could not reach the Desearch relay. Check that it is running.",
      "error",
    );
    return;
  }

  if (results.length === 0) {
    await editor.flashNotification("Desearch found no usable links.");
    return;
  }

  const selected = await editor.pickMany({
    title: "Desearch results",
    message: "Select the links to insert into this note.",
    items: results.map(({ rank, title, url }) => ({
      id: String(rank),
      label: `${rank}. ${title} (${url})`,
    })),
    confirmLabel: "Insert links",
  });
  if (!selected?.length) {
    await editor.flashNotification("No Desearch links inserted.");
    return;
  }
  if (await editor.getCurrentPage() !== page) {
    await editor.flashNotification("The active note changed. Run Desearch again.");
    return;
  }

  const links = results
    .filter(({ rank }) => selected.includes(String(rank)))
    .map(markdownLink);
  if (links.length > 0) {
    await editor.insertAtCursor(`\n\n${links.join("\n")}\n\n`, true);
  }
}
