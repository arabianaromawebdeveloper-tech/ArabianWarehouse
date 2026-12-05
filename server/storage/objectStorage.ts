import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { AppConfig } from "../config.js";

export interface StoredObject {
  objectKey: string;
  driver: "local-private" | "s3";
  sha256: string;
  sizeBytes: number;
}

export interface ObjectStorage {
  readonly driver: "local-private" | "s3";
  putPrivateObject(
    buffer: Buffer,
    contentType: string,
    options?: { objectKey?: string },
  ): Promise<StoredObject>;
  getPrivateObject(objectKey: string): Promise<Buffer>;
  healthCheck(): Promise<{ ok: boolean; detail: string }>;
}

const VALID_OBJECT_KEY = /^manifests\/([0-9a-f-]{36}|[A-Z0-9]{2,8}\d{8}UNIQUE\d{3,})$/;

export function assertValidObjectKey(objectKey: string): void {
  if (!VALID_OBJECT_KEY.test(objectKey)) {
    throw new Error("Invalid object storage key");
  }
}

export function sanitizeStorageErrorMessage(
  error: unknown,
  secrets: readonly string[] = [],
): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Object storage request failed";

  let sanitized = raw
    .replace(/Credential=[^,\s]+/gi, "Credential=[REDACTED]")
    .replace(/Signature=[a-f0-9]+/gi, "Signature=[REDACTED]")
    .replace(/Authorization:\s*[^\s]+/gi, "Authorization:[REDACTED]")
    .replace(/X-Amz-Security-Token=[^&\s]+/gi, "X-Amz-Security-Token=[REDACTED]");

  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      sanitized = sanitized.replaceAll(secret, "[REDACTED]");
    }
  }

  return sanitized.slice(0, 240);
}

export class LocalPrivateObjectStorage implements ObjectStorage {
  readonly driver = "local-private" as const;

  constructor(
    private readonly baseDir: string,
    private readonly maxUploadBytes = 50 * 1024 * 1024,
  ) {
    fs.mkdirSync(this.baseDir, { recursive: true, mode: 0o700 });
  }

  private resolveSafePath(objectKey: string): string {
    assertValidObjectKey(objectKey);
    const full = path.resolve(this.baseDir, objectKey);
    const baseResolved = path.resolve(this.baseDir);
    if (!full.startsWith(baseResolved + path.sep)) {
      throw new Error("Path traversal blocked in private object storage");
    }
    return full;
  }

  async putPrivateObject(
    buffer: Buffer,
    _contentType?: string,
    options?: { objectKey?: string },
  ): Promise<StoredObject> {
    if (buffer.byteLength <= 0 || buffer.byteLength > this.maxUploadBytes) {
      throw new Error("Object size violates upload size restrictions");
    }
    const objectKey = options?.objectKey ?? `manifests/${crypto.randomUUID()}`;
    const dest = this.resolveSafePath(objectKey);
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
    fs.writeFileSync(dest, buffer, { mode: 0o600, flag: "wx" });

    return {
      objectKey,
      driver: this.driver,
      sha256: crypto.createHash("sha256").update(buffer).digest("hex"),
      sizeBytes: buffer.byteLength,
    };
  }

  async getPrivateObject(objectKey: string): Promise<Buffer> {
    const target = this.resolveSafePath(objectKey);
    return fs.readFileSync(target);
  }

  async healthCheck(): Promise<{ ok: boolean; detail: string }> {
    try {
      fs.accessSync(this.baseDir, fs.constants.R_OK | fs.constants.W_OK);
      return { ok: true, detail: "Private directory writable" };
    } catch (error) {
      return {
        ok: false,
        detail: sanitizeStorageErrorMessage(error),
      };
    }
  }
}

export interface S3ClientLike {
  send(command: unknown, options?: { abortSignal?: AbortSignal }): Promise<unknown>;
}

export interface S3StorageOptions {
  bucket: string;
  region: string;
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  maxUploadBytes?: number;
  maxAttempts?: number;
  client?: S3ClientLike;
}

export class S3PrivateObjectStorage implements ObjectStorage {
  readonly driver = "s3" as const;
  readonly bucket: string;
  readonly region: string;
  readonly endpoint: string;
  readonly forcePathStyle = true;
  private readonly client: S3ClientLike;
  private readonly maxUploadBytes: number;
  private readonly secrets: string[];

  constructor(opts: S3StorageOptions) {
    this.bucket = opts.bucket;
    this.region = opts.region;
    this.endpoint = opts.endpoint;
    this.maxUploadBytes = opts.maxUploadBytes ?? 50 * 1024 * 1024;
    this.secrets = [opts.accessKeyId, opts.secretAccessKey].filter(Boolean);
    this.client =
      opts.client ??
      new S3Client({
        region: opts.region,
        endpoint: opts.endpoint,
        forcePathStyle: true,
        maxAttempts: opts.maxAttempts ?? 3,
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
        credentials: {
          accessKeyId: opts.accessKeyId,
          secretAccessKey: opts.secretAccessKey,
        },
      });
  }

  async putPrivateObject(
    buffer: Buffer,
    contentType: string,
    options?: { objectKey?: string },
  ): Promise<StoredObject> {
    if (buffer.byteLength <= 0 || buffer.byteLength > this.maxUploadBytes) {
      throw new Error("Object size violates upload size restrictions");
    }

    const objectKey = options?.objectKey ?? `manifests/${crypto.randomUUID()}`;
    assertValidObjectKey(objectKey);

    const payloadHash = crypto
      .createHash("sha256")
      .update(buffer)
      .digest("hex");

    // Rely on bucket private configuration & application RBAC without x-amz-acl headers
    // so S3-compatible providers with Object Ownership / ACLs disabled accept uploads cleanly.
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: objectKey,
      Body: buffer,
      ContentType: contentType || "application/octet-stream",
    });

    try {
      await this.client.send(command, {
        abortSignal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new Error(
        `S3 private object PUT failed: ${sanitizeStorageErrorMessage(error, this.secrets)}`,
      );
    }

    return {
      objectKey,
      driver: this.driver,
      sha256: payloadHash,
      sizeBytes: buffer.byteLength,
    };
  }

  async getPrivateObject(objectKey: string): Promise<Buffer> {
    assertValidObjectKey(objectKey);

    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: objectKey,
    });

    try {
      const response = (await this.client.send(command, {
        abortSignal: AbortSignal.timeout(15_000),
      })) as {
        Body?: { transformToByteArray?: () => Promise<Uint8Array> } | Uint8Array | Buffer;
      };

      const body = response?.Body;
      if (!body) {
        throw new Error("Empty S3 object body");
      }
      if (Buffer.isBuffer(body)) {
        return body;
      }
      if (body instanceof Uint8Array) {
        return Buffer.from(body);
      }
      if (typeof body.transformToByteArray === "function") {
        const bytes = await body.transformToByteArray();
        return Buffer.from(bytes);
      }
      throw new Error("Unsupported S3 object stream type");
    } catch (error) {
      throw new Error(
        `S3 private object GET failed: ${sanitizeStorageErrorMessage(error, this.secrets)}`,
      );
    }
  }

  async healthCheck(): Promise<{ ok: boolean; detail: string }> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }), {
        abortSignal: AbortSignal.timeout(10_000),
      });
      return { ok: true, detail: "S3 bucket reachable" };
    } catch (error) {
      return {
        ok: false,
        detail: sanitizeStorageErrorMessage(error, this.secrets),
      };
    }
  }
}

export function createObjectStorage(config: AppConfig): ObjectStorage {
  if (config.storageDriver === "s3") {
    return new S3PrivateObjectStorage({
      bucket: config.s3Bucket,
      region: config.s3Region,
      endpoint: config.s3Endpoint,
      accessKeyId: config.s3AccessKeyId,
      secretAccessKey: config.s3SecretAccessKey,
      maxUploadBytes: config.maxUploadBytes,
    });
  }
  return new LocalPrivateObjectStorage(
    config.storageLocalDir,
    config.maxUploadBytes,
  );
}
