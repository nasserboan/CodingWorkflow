import { EventEmitter } from "node:events";
import type { WebSocket } from "ws";
import type { ServerEvent } from "@coding-workflows/contracts";

export class EventHub extends EventEmitter {
  private readonly clients = new Set<WebSocket>();

  addClient(socket: WebSocket) {
    this.clients.add(socket);
    socket.once("close", () => this.clients.delete(socket));
  }

  hasClients() {
    return this.clients.size > 0;
  }

  publish(event: ServerEvent) {
    const encoded = JSON.stringify(event);
    for (const client of this.clients) {
      if (client.readyState === client.OPEN) client.send(encoded);
    }
    this.emit("event", event);
  }
}
