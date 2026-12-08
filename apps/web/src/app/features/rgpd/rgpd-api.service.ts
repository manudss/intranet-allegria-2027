import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';

export type RgpdAuditAction = 'CREATE' | 'UPDATE' | 'DELETE' | 'VIEW' | 'EXPORT';
export type RgpdDataCategory = 'PARTICIPANTS' | 'SANTE' | 'BENEVOLES' | 'FAMILLES_ACCUEIL' | 'AUTRE';
export type RgpdAlertSeverity = 'WARNING' | 'CRITICAL';
export type RgpdAlertStatus = 'OPEN' | 'RESOLVED' | 'FALSE_POSITIVE';

export interface RgpdActor {
  id: number;
  email: string;
  roles?: string[];
}

export interface RgpdEvent {
  id: number;
  createdAt: string;
  action: RgpdAuditAction;
  category: RgpdDataCategory;
  entityType: string;
  entityId: number | null;
  detail: string | null;
  user: RgpdActor | null;
}

export interface RgpdEventSearch {
  limit?: number;
  offset?: number;
  userId?: string;
  action?: RgpdAuditAction | '';
  category?: RgpdDataCategory | '';
  entityType?: string;
  entityId?: string;
  from?: string;
  to?: string;
  q?: string;
}

export interface RgpdEventSearchResult {
  items: RgpdEvent[];
  total: number;
  limit: number;
  offset: number;
  retentionNote: string;
}

export interface RgpdAlert {
  id: number;
  rule: string;
  severity: RgpdAlertSeverity;
  status: RgpdAlertStatus;
  message: string;
  createdAt: string;
  user: RgpdActor | null;
}

export interface RgpdAlertListResult {
  items: RgpdAlert[];
  total: number;
  limit: number;
  offset: number;
}

export interface RgpdSummary {
  modifications: number;
  modificationsPrevious: number;
  sensitiveAccess: number;
  exports: number;
  openAlerts: number;
  sensitiveByCategory: { category: RgpdDataCategory; count: number }[];
}

export interface RgpdDayCount {
  day: string;
  total: number;
  modifications: number;
  sensitiveViews: number;
  exports: number;
}

export interface RgpdByDayResult {
  from: string;
  to: string;
  days: RgpdDayCount[];
}

export interface RgpdHeatmapResult {
  days: { day: string; count: number }[];
}

export interface RgpdDistributionResult {
  byAction: { action: RgpdAuditAction; count: number }[];
  byCategory: { category: RgpdDataCategory; count: number }[];
}

export interface RgpdConfig {
  retentionNote: string;
  recommendation: string;
  recommendationUrl: string;
}

function toParams(search: Record<string, unknown>): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(search)) {
    if (value !== undefined && value !== null && value !== '') {
      params = params.set(key, String(value));
    }
  }
  return params;
}

@Injectable({ providedIn: 'root' })
export class RgpdApiService {
  private readonly http = inject(HttpClient);

  searchEvents(search: RgpdEventSearch): Observable<RgpdEventSearchResult> {
    return this.http.get<RgpdEventSearchResult>('/api/rgpd/events', {
      params: toParams({ ...search }),
    });
  }

  /** Export CSV du journal filtré. Téléchargé via HttpClient pour envoyer l'authentification ; l'appel est tracé côté serveur. */
  exportEvents(search: RgpdEventSearch): Observable<Blob> {
    return this.http.get('/api/rgpd/events/export', {
      params: toParams({ ...search }),
      responseType: 'blob',
    });
  }

  listActors(): Observable<RgpdActor[]> {
    return this.http.get<RgpdActor[]>('/api/rgpd/users');
  }

  listAlerts(status?: RgpdAlertStatus | ''): Observable<RgpdAlertListResult> {
    return this.http.get<RgpdAlertListResult>('/api/rgpd/alerts', {
      params: toParams({ status: status ?? '' }),
    });
  }

  updateAlertStatus(id: number, status: RgpdAlertStatus): Observable<RgpdAlert> {
    return this.http.patch<RgpdAlert>(`/api/rgpd/alerts/${id}`, { status });
  }

  summary(): Observable<RgpdSummary> {
    return this.http.get<RgpdSummary>('/api/rgpd/stats/summary');
  }

  byDay(from?: string, to?: string): Observable<RgpdByDayResult> {
    return this.http.get<RgpdByDayResult>('/api/rgpd/stats/by-day', {
      params: toParams({ from, to }),
    });
  }

  heatmap(): Observable<RgpdHeatmapResult> {
    return this.http.get<RgpdHeatmapResult>('/api/rgpd/stats/heatmap');
  }

  distribution(from?: string, to?: string): Observable<RgpdDistributionResult> {
    return this.http.get<RgpdDistributionResult>('/api/rgpd/stats/distribution', {
      params: toParams({ from, to }),
    });
  }

  config(): Observable<RgpdConfig> {
    return this.http.get<RgpdConfig>('/api/rgpd/config');
  }
}
