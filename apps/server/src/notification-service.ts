import { execFile } from "node:child_process";

export class NotificationService {
  notify(title: string, body: string) {
    const escapedTitle = title.replace(/["\\]/g, "");
    const escapedBody = body.replace(/["\\]/g, "");
    execFile(
      "osascript",
      ["-e", `display notification "${escapedBody}" with title "${escapedTitle}"`],
      () => undefined,
    );
  }
}
