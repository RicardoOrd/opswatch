import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { TitleStrategy, provideRouter } from '@angular/router';
import { AppTitleStrategy } from './app.title-strategy';
import { routes } from './app.routes';
import { authInterceptor } from './core/session/auth.interceptor';
import { SessionService } from './core/session/session.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideHttpClient(withInterceptors([authInterceptor])),
    { provide: TitleStrategy, useClass: AppTitleStrategy },
    // Before the first navigation: a refresh with the cookie says whether there is a session.
    provideAppInitializer(() => inject(SessionService).restore()),
  ],
};
