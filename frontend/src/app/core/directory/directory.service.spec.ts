import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { DirectoryService } from './directory.service';

const page = (items: unknown[]) => ({ items, page: {} });

describe('DirectoryService', () => {
  let directory: DirectoryService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    directory = TestBed.inject(DirectoryService);
    http = TestBed.inject(HttpTestingController);
  });

  async function loadOrgs(items: unknown[], ...args: [boolean?, boolean?]) {
    const loading = directory.loadOrganizations(...args);
    http.expectOne('/api/v1/organizations?size=100').flush(page(items));
    await loading;
  }

  it('keeps the role of the user in each organization', async () => {
    await loadOrgs([
      { id: 'o1', name: 'A', myRole: 'ADMIN', createdAt: '2026-11-02T10:00:00Z' },
      { id: 'o2', name: 'B', myRole: 'nonsense' },
    ]);

    expect(directory.roleOf('o1')).toBe('ADMIN');
    expect(directory.roleOf('o2')).toBeNull();
    expect(directory.roleOf('missing')).toBeNull();
    expect(directory.roleOf(null)).toBeNull();
    expect(directory.organizations().items[0]?.createdAt).toBe('2026-11-02T10:00:00Z');
  });

  it('reloads quietly: the old list stays until the new one arrives', async () => {
    await loadOrgs([{ id: 'o1', name: 'A', myRole: 'OWNER' }]);

    const reloading = directory.loadOrganizations(true, true);
    expect(directory.organizations().status).toBe('ready');
    expect(directory.organizations().items).toHaveLength(1);
    http
      .expectOne('/api/v1/organizations?size=100')
      .flush(page([{ id: 'o1', name: 'A2', myRole: 'OWNER' }]));
    await reloading;

    expect(directory.organizations().items[0]?.name).toBe('A2');
  });

  it('keeps the list when a quiet reload fails, and goes to error when a normal one does', async () => {
    await loadOrgs([{ id: 'o1', name: 'A', myRole: 'OWNER' }]);

    const quiet = directory.loadOrganizations(true, true);
    http.expectOne('/api/v1/organizations?size=100').flush({}, { status: 500, statusText: 'x' });
    await quiet;
    expect(directory.organizations().status).toBe('ready');

    const loud = directory.loadOrganizations(true);
    expect(directory.organizations().status).toBe('loading');
    http.expectOne('/api/v1/organizations?size=100').flush({}, { status: 500, statusText: 'x' });
    await loud;
    expect(directory.organizations().status).toBe('error');
  });

  it('keeps the description of the projects and forgets a removed one at once', async () => {
    const loading = directory.loadProjects('o1');
    http
      .expectOne('/api/v1/organizations/o1/projects?size=100')
      .flush(page([{ id: 'p1', name: 'P', description: 'd' }, { id: 'p2', name: 'Q' }]));
    await loading;
    expect(directory.projectsOf('o1').items[0]?.description).toBe('d');

    directory.removeProject('o1', 'p1');
    expect(directory.projectsOf('o1').items.map((p) => p.id)).toEqual(['p2']);
  });

  it('forgets a removed organization at once', async () => {
    await loadOrgs([
      { id: 'o1', name: 'A', myRole: 'OWNER' },
      { id: 'o2', name: 'B', myRole: 'OWNER' },
    ]);

    directory.removeOrganization('o1');

    expect(directory.organizations().items.map((o) => o.id)).toEqual(['o2']);
  });
});
