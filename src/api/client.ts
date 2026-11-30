let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers ?? {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const response = await fetch(path, {
    ...options,
    headers,
  });

  if (!response.ok) {
    let errorMessage = `Request failed (${response.status})`;
    try {
      const errBody = (await response.json()) as { error?: string };
      if (errBody?.error) {
        errorMessage = errBody.error;
      }
    } catch {
      // Ignore parse errors
    }
    throw new Error(errorMessage);
  }

  return (await response.json()) as T;
}

export async function downloadCsvReport(queryParams: URLSearchParams): Promise<void> {
  const headers = new Headers();
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const response = await fetch(`/api/reports/csv?${queryParams.toString()}`, { headers });
  if (!response.ok) {
    let errorMessage = 'Failed to generate CSV report.';
    try {
      const errBody = (await response.json()) as { error?: string };
      if (errBody?.error) errorMessage = errBody.error;
    } catch {
      // ignore
    }
    throw new Error(errorMessage);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const disposition = response.headers.get('Content-Disposition');
  const match = disposition?.match(/filename="([^"]+)"/);
  link.download = match?.[1] ?? 'cycletrack_production_report.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
