import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { components } from '../../api/schema';
import { Versioned, versioned } from '../http/versioned';

type Schemas = components['schemas'];

export type Organization = Schemas['OrganizationResponse'];
export type Project = Schemas['ProjectResponse'];
export type CreateProjectBody = Schemas['CreateProjectRequest'];
export type UpdateProjectBody = Schemas['UpdateProjectRequest'];

/** The endpoints that create, rename and delete organizations and projects. */
@Injectable({ providedIn: 'root' })
export class OrganizationApi {
  private readonly http = inject(HttpClient);

  createOrganization(name: string): Promise<Organization> {
    return firstValueFrom(this.http.post<Organization>('/api/v1/organizations', { name }));
  }

  renameOrganization(orgId: string, name: string): Promise<Organization> {
    return firstValueFrom(this.http.patch<Organization>(organizationUrl(orgId), { name }));
  }

  async deleteOrganization(orgId: string): Promise<void> {
    await firstValueFrom(this.http.delete<void>(organizationUrl(orgId)));
  }

  createProject(orgId: string, body: CreateProjectBody): Promise<Project> {
    return firstValueFrom(this.http.post<Project>(`${organizationUrl(orgId)}/projects`, body));
  }

  getProject(projectId: string): Promise<Versioned<Project>> {
    return versioned(this.http.get<Project>(projectUrl(projectId), { observe: 'response' }));
  }

  updateProject(
    projectId: string,
    body: UpdateProjectBody,
    etag: string | null,
  ): Promise<Versioned<Project>> {
    return versioned(
      this.http.patch<Project>(projectUrl(projectId), body, {
        observe: 'response',
        headers: etag ? { 'If-Match': etag } : {},
      }),
    );
  }

  async deleteProject(projectId: string): Promise<void> {
    await firstValueFrom(this.http.delete<void>(projectUrl(projectId)));
  }
}

function organizationUrl(orgId: string): string {
  return `/api/v1/organizations/${encodeURIComponent(orgId)}`;
}

function projectUrl(projectId: string): string {
  return `/api/v1/projects/${encodeURIComponent(projectId)}`;
}
