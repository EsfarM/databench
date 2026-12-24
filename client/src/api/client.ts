import type {
  BenchmarkResponse,
  CuratedIndexStatus,
  HealthResponse,
  PlannerSettings,
  SavedBenchmarkRecord,
  SavedBenchmarkSummary,
  SqlChallenge,
  WarehousePreviewResponse,
  WarehouseTableInfo,
} from '../types/databench';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
  };

  if (!res.ok) {
    throw new ApiError(
      data.error || `Request failed with status ${res.status}`,
      res.status,
      data.code
    );
  }

  return data as T;
}

export const api = {
  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>('/api/health');
  },

  async getChallenges(): Promise<SqlChallenge[]> {
    const res = await requestJson<{ challenges: SqlChallenge[] }>(
      '/api/sql-lab/challenges'
    );
    return res.challenges;
  },

  async getIndexes(): Promise<CuratedIndexStatus[]> {
    const res = await requestJson<{ indexes: CuratedIndexStatus[] }>(
      '/api/sql-lab/indexes'
    );
    return res.indexes;
  },

  toggleIndex(
    indexId: string,
    enabled: boolean
  ): Promise<{
    index: CuratedIndexStatus;
    buildTimeMs: number | null;
    indexes: CuratedIndexStatus[];
  }> {
    return requestJson('/api/sql-lab/indexes/toggle', {
      method: 'POST',
      body: JSON.stringify({ indexId, enabled }),
    });
  },

  async resetIndexes(): Promise<CuratedIndexStatus[]> {
    const res = await requestJson<{ indexes: CuratedIndexStatus[] }>(
      '/api/sql-lab/indexes/reset',
      { method: 'POST' }
    );
    return res.indexes;
  },

  runBenchmark(payload: {
    mode: 'ab' | 'single';
    queryA: string;
    queryB?: string;
    iterations: 1 | 3 | 5;
    plannerSettings: PlannerSettings;
  }): Promise<BenchmarkResponse> {
    return requestJson<BenchmarkResponse>('/api/sql-lab/benchmark', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async listRuns(limit = 20): Promise<SavedBenchmarkSummary[]> {
    const res = await requestJson<{ runs: SavedBenchmarkSummary[] }>(
      `/api/sql-lab/runs?limit=${limit}`
    );
    return res.runs;
  },

  saveRun(payload: {
    title: string;
    challengeId: string | null;
    result: BenchmarkResponse;
  }): Promise<{ id: string; createdAt: string; sharePath: string }> {
    return requestJson('/api/sql-lab/runs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getRun(id: string): Promise<SavedBenchmarkRecord> {
    const res = await requestJson<{ run: SavedBenchmarkRecord }>(
      `/api/sql-lab/runs/${id}`
    );
    return res.run;
  },

  async getWarehouseTables(): Promise<WarehouseTableInfo[]> {
    const res = await requestJson<{ tables: WarehouseTableInfo[] }>(
      '/api/warehouse/tables'
    );
    return res.tables;
  },

  getWarehousePreview(tableName: string): Promise<WarehousePreviewResponse> {
    return requestJson<WarehousePreviewResponse>(
      `/api/warehouse/tables/${encodeURIComponent(tableName)}/preview`
    );
  },
};
