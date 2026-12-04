import type { IncomingMessage, ServerResponse } from "node:http";
import { handleServerlessRequest } from "../server/serverless.js";

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  await handleServerlessRequest(req, res);
}
