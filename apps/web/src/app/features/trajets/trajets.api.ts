import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { TrajetItem, TrajetPayload, TrajetPlaceChoice } from './trajets.models';

@Injectable({ providedIn: 'root' })
export class TrajetsApiService {
  private readonly http = inject(HttpClient);
  private readonly path = '/api/trajets';

  list(): Observable<TrajetItem[]> {
    return this.http.get<TrajetItem[]>(this.path);
  }
  get(id: number): Observable<TrajetItem> {
    return this.http.get<TrajetItem>(`${this.path}/${id}`);
  }
  places(): Observable<TrajetPlaceChoice[]> {
    return this.http.get<TrajetPlaceChoice[]>(`${this.path}/places`);
  }
  create(payload: TrajetPayload): Observable<TrajetItem> {
    return this.http.post<TrajetItem>(this.path, payload);
  }
  update(id: number, payload: TrajetPayload): Observable<TrajetItem> {
    return this.http.put<TrajetItem>(`${this.path}/${id}`, payload);
  }
  remove(id: number): Observable<{ deleted: boolean }> {
    return this.http.delete<{ deleted: boolean }>(`${this.path}/${id}`);
  }
}
