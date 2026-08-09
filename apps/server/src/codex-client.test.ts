import { describe, expect, it } from "vitest";
import { HANDOVER_OUTPUT_SCHEMA } from "./codex-client.js";

type SchemaNode = {
  type?: string | string[];
  properties?: Record<string, SchemaNode>;
  required?: string[];
  items?: SchemaNode;
};

function expectStrictObjectRequirements(schema: SchemaNode) {
  if (schema.properties) {
    expect(new Set(schema.required)).toEqual(new Set(Object.keys(schema.properties)));
    for (const property of Object.values(schema.properties)) expectStrictObjectRequirements(property);
  }
  if (schema.items) expectStrictObjectRequirements(schema.items);
}

describe("CodexClient", () => {
  it("requires every property in the strict handover output schema", () => {
    expectStrictObjectRequirements(HANDOVER_OUTPUT_SCHEMA as unknown as SchemaNode);
  });
});
