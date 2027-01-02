import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { RegistryContext } from "@effect/atom-react";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { serverEnvironment } from "~/state/server";
import { environmentThreadShells } from "~/state/threads";
import {
  assistantEnvironmentKey,
  captureAssistantTasks,
} from "@t3tools/client-runtime/state/thread-inbox";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import "~/index.css";
import { WorkAssistantBoard, WorkAssistantSelection } from "./WorkAssistantBoard";

it("keeps the board open while selecting and removing tasks on a narrow screen", async () => {
  const environmentId = EnvironmentId.make("env");
  const item = {
    threadId: null,
    runId: null,
    nativePending: false,
    notionPage: null,
    progress: "",
  };
  const inbox = [
    {
      environmentId: "env",
      assistantThreadId: "desk",
      snapshot: {
        unavailable: false,
        omitted: 0,
        items: [
          {
            ...item,
            id: 123,
            title: "Search filters",
            reason: "Where should filters appear?",
            previousUrl: "https://app.t3.codes/threads/00000000-0000-4000-8000-000000000001/old",
          },
        ],
        desk: {
          threadId: "desk",
          omitted: 0,
          recent: [],
          latestSubmission: 789,
          latestSubmissions: [456, 789],
          items: [
            {
              ...item,
              id: 456,
              threadId: "runner",
              title: "Keyboard support",
              reason: "Check keyboard navigation",
              state: "idle",
              today: true,
            },
            {
              ...item,
              id: 789,
              threadId: "runner-2",
              title: "Touch support",
              reason: "Check touch targets",
              state: "running",
            },
          ],
        },
      },
    },
  ];
  const registry = AtomRegistry.make({
    initialValues: [
      [
        serverEnvironment.assistantBoardSources(assistantEnvironmentKey(environmentId, [])),
        inbox,
        { skipInitialRun: true },
      ],
      [
        environmentThreadShells.quietThreadShellsAtom,
        [
          { environmentId, id: "runner-2", title: "Touch support" },
          { environmentId, id: "runner", title: "Keyboard support" },
          { environmentId, id: "review", title: "Review", hasPendingApprovals: true },
        ],
        { skipInitialRun: true },
      ],
    ],
  });
  registry.mount(
    serverEnvironment.assistantBoardSources(assistantEnvironmentKey(environmentId, [])),
  );
  registry.mount(environmentThreadShells.quietThreadShellsAtom);
  await page.viewport(390, 800);
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <div className="bg-background text-foreground">
        <WorkAssistantBoard
          environmentId={environmentId}
          threadKey="desk"
          welcome={false}
          locked={false}
        />
        <WorkAssistantSelection threadKey="desk" />
      </div>
    </RegistryContext.Provider>,
  );
  expect(screen.container.textContent).toContain("Work overview");
  await expect
    .element(screen.getByRole("link", { name: /#456/ }))
    .toHaveAttribute("href", "/env/runner");
  await expect
    .element(screen.getByRole("link", { name: /#789/ }))
    .toHaveAttribute("href", "/env/runner-2");
  await expect
    .element(screen.getByRole("link", { name: /Needs approval/ }))
    .toHaveAttribute("href", "/env/review");
  expect(screen.container.scrollWidth).toBeLessThanOrEqual(390);
  const toggle = screen.getByRole("button", { name: /Work overview/ });
  await toggle.click();
  const first = screen.getByRole("button", { name: /^Search filters/ });
  await first.click();
  await screen.getByRole("button", { name: /^Keyboard support/ }).click();
  await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
  await expect.element(first).toHaveAttribute("aria-pressed", "true");
  expect(captureAssistantTasks(registry, "desk", "All done")?.text).toBe(
    "工作 #123 #456\nAll done",
  );
  await expect
    .element(screen.getByRole("link"))
    .toHaveAttribute(
      "href",
      "https://app.t3.codes/threads/00000000-0000-4000-8000-000000000001/old",
    );
  expect(screen.container.scrollWidth).toBeLessThanOrEqual(390);
  await screen.getByRole("button", { name: /^Remove #123/ }).click();
  await expect.element(first).toHaveAttribute("aria-pressed", "false");
  expect(captureAssistantTasks(registry, "desk", "All done")?.text).toBe("工作 #456\nAll done");
  await page.viewport(1280, 800);
  await expect.element(screen.getByRole("button", { name: /^Remove #456/ })).toBeVisible();
  await screen.unmount();
  registry.dispose();
});
