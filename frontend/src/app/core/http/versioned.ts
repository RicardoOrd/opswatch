import { HttpResponse } from '@angular/common/http';
import { Observable, firstValueFrom } from 'rxjs';

/** A body with the `ETag` that came with it, for the `If-Match` of the next write. */
export type Versioned<T> = { readonly body: T; readonly etag: string | null };

export async function versioned<T>(request: Observable<HttpResponse<T>>): Promise<Versioned<T>> {
  const response = await firstValueFrom(request);
  return { body: response.body as T, etag: response.headers.get('ETag') };
}
