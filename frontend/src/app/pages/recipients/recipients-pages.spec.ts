import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { button, heading, settle, text } from '../../testing/dom';
import { ConfirmRecipientPage } from './confirm-recipient-page';
import { UnsubscribePage } from './unsubscribe-page';

const CONFIRM = '/api/v1/notification-recipients/confirm';
const UNSUBSCRIBE = '/api/v1/notification-recipients/unsubscribe';
const RESUBSCRIBE = '/api/v1/notification-recipients/resubscribe';

/** What the address looked like when each API call left, to prove the fragment was gone by then. */
const seen: { url: string; href: string }[] = [];

function configure(): HttpTestingController {
  seen.length = 0;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(
        withInterceptors([
          (request, next) => {
            seen.push({ url: request.url, href: location.href });
            return next(request);
          },
        ]),
      ),
      provideHttpClientTesting(),
    ],
  });
  return TestBed.inject(HttpTestingController);
}

const visit = (path: string) => history.replaceState(null, '', path);
const noContent = { status: 204, statusText: 'No Content' };

let http: HttpTestingController;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  http = configure();
});

afterEach(() => {
  http.verify();
  visit('/');
  localStorage.clear();
  sessionStorage.clear();
});

describe('ConfirmRecipientPage', () => {
  it('clears the fragment, then sends the token once when it loads, and confirms on 204', async () => {
    visit('/notification-recipients/confirm#token=oct_secret');
    const fixture = TestBed.createComponent(ConfirmRecipientPage);
    const root = fixture.nativeElement as HTMLElement;

    const call = http.expectOne(CONFIRM);
    expect(call.request.method).toBe('POST');
    expect(call.request.body).toEqual({ token: 'oct_secret' });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.href).not.toContain('#');
    expect(seen[0]?.href).not.toContain('oct_secret');
    expect(location.hash).toBe('');
    expect(location.pathname).toBe('/notification-recipients/confirm');
    await settle(fixture);
    expect(heading(root)).toBe('Confirming your email address');

    call.flush(null, noContent);
    await settle(fixture);

    expect(heading(root)).toBe('Email address confirmed');
    expect(text(root)).toContain('unsubscribe');
    expect(text(root)).not.toContain('oct_secret');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('says the link does not work on 400, with the invalid-token code or the validation one', async () => {
    for (const code of ['invalid-token', 'validation-error']) {
      TestBed.resetTestingModule();
      http = configure();
      visit('/notification-recipients/confirm#token=oct_old');
      const fixture = TestBed.createComponent(ConfirmRecipientPage);

      http.expectOne(CONFIRM).flush({ code, status: 400 }, { status: 400, statusText: 'Bad Request' });
      await settle(fixture);

      expect(heading(fixture.nativeElement)).toBe("This link doesn't work");
      expect(text(fixture.nativeElement)).toContain('Ask whoever added your address');
    }
  });

  it('says the link does not work, without calling the API, when there is no token', async () => {
    visit('/notification-recipients/confirm');
    const fixture = TestBed.createComponent(ConfirmRecipientPage);
    await settle(fixture);

    expect(heading(fixture.nativeElement)).toBe("This link doesn't work");
    http.expectNone(CONFIRM);
  });

  it('asks to try again in a minute on 429', async () => {
    visit('/notification-recipients/confirm#token=oct_x');
    const fixture = TestBed.createComponent(ConfirmRecipientPage);

    http
      .expectOne(CONFIRM)
      .flush({ code: 'rate-limited', status: 429 }, { status: 429, statusText: 'Too Many Requests' });
    await settle(fixture);

    expect(heading(fixture.nativeElement)).toBe('Too many attempts');
    expect(text(fixture.nativeElement)).toContain('Try again in a minute.');
  });
});

describe('UnsubscribePage', () => {
  it('clears the fragment and sends nothing until the click', async () => {
    visit('/notification-recipients/unsubscribe#token=ous_secret');
    const fixture = TestBed.createComponent(UnsubscribePage);
    const root = fixture.nativeElement as HTMLElement;
    await settle(fixture);

    expect(location.hash).toBe('');
    expect(location.pathname).toBe('/notification-recipients/unsubscribe');
    expect(heading(root)).toBe('Unsubscribe from notices');
    expect(button(root, 'Unsubscribe')).not.toBeNull();
    http.expectNone(UNSUBSCRIBE);
    http.expectNone(RESUBSCRIBE);
    expect(seen).toHaveLength(0);
  });

  it('unsubscribes on the click with the token, then offers Resubscribe with the same token', async () => {
    visit('/notification-recipients/unsubscribe#token=ous_secret');
    const fixture = TestBed.createComponent(UnsubscribePage);
    const root = fixture.nativeElement as HTMLElement;
    await settle(fixture);

    (button(root, 'Unsubscribe') as HTMLButtonElement).click();
    const first = http.expectOne(UNSUBSCRIBE);
    expect(first.request.body).toEqual({ token: 'ous_secret' });
    expect(seen[0]?.href).not.toContain('ous_secret');
    first.flush(null, noContent);
    await settle(fixture);

    expect(heading(root)).toBe("You're unsubscribed");
    expect(text(root)).toContain('will not send you anything else');

    (button(root, 'Resubscribe') as HTMLButtonElement).click();
    const second = http.expectOne(RESUBSCRIBE);
    expect(second.request.body).toEqual({ token: 'ous_secret' });
    second.flush(null, noContent);
    await settle(fixture);

    expect(heading(root)).toBe("You're subscribed again");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('says the link does not work on 400', async () => {
    visit('/notification-recipients/unsubscribe#token=ous_bad');
    const fixture = TestBed.createComponent(UnsubscribePage);
    await settle(fixture);

    (button(fixture.nativeElement, 'Unsubscribe') as HTMLButtonElement).click();
    http
      .expectOne(UNSUBSCRIBE)
      .flush({ code: 'invalid-token', status: 400 }, { status: 400, statusText: 'Bad Request' });
    await settle(fixture);

    expect(heading(fixture.nativeElement)).toBe("This link doesn't work");
  });

  it('says the link does not work, without a button, when there is no token', async () => {
    visit('/notification-recipients/unsubscribe');
    const fixture = TestBed.createComponent(UnsubscribePage);
    await settle(fixture);

    expect(heading(fixture.nativeElement)).toBe("This link doesn't work");
    expect(button(fixture.nativeElement, 'Unsubscribe')).toBeNull();
    http.expectNone(UNSUBSCRIBE);
  });

  it('shows the rate limit as an alert and keeps the button so the click can be repeated', async () => {
    visit('/notification-recipients/unsubscribe#token=ous_x');
    const fixture = TestBed.createComponent(UnsubscribePage);
    const root = fixture.nativeElement as HTMLElement;
    await settle(fixture);

    (button(root, 'Unsubscribe') as HTMLButtonElement).click();
    http
      .expectOne(UNSUBSCRIBE)
      .flush({ code: 'rate-limited', status: 429 }, { status: 429, statusText: 'Too Many Requests' });
    await settle(fixture);

    expect(text(root.querySelector('[role="alert"]'))).toContain(
      'Too many attempts. Try again in a minute.',
    );
    expect(heading(root)).toBe('Unsubscribe from notices');

    (button(root, 'Unsubscribe') as HTMLButtonElement).click();
    http.expectOne(UNSUBSCRIBE).flush(null, noContent);
    await settle(fixture);
    expect(heading(root)).toBe("You're unsubscribed");
  });
});
