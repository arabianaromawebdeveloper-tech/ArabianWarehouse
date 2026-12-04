export type QueryRow = Record<string, unknown>;

export interface QueryResult<T extends QueryRow = QueryRow> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T extends QueryRow = QueryRow>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<QueryResult<T>>;
  exec?(sql: string): Promise<void>;
}

export interface DbAdapter extends DbClient {
  withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
