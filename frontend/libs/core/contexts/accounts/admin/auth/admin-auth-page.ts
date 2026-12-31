import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { ThemeToggle } from '@basic/components';
import { AdminSite } from '@basic/contexts/website/admin/site';
import { AdminLanguage, AdminLanguageMenu } from '@basic/features/admin-language';
import { AuthShell } from '@basic/shells';
import { Logo } from '@basic/templates';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { combineLatest, switchMap } from 'rxjs';

/**
 * The frame of the anonymous admin pages (sign-in, forgot password, reset, invitation; R-32-13): the auth shell as the
 * whole screen with the site logo, the page heading (also the document title), the way back to the website, the
 * language and theme switch below the card (R-32-16). The page projects its body. The pages load nothing from other
 * origins (R-95-37).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminLanguageMenu, AuthShell, Logo, ThemeToggle, TranslocoPipe],
  selector: 'bx-admin-auth-page',
  styleUrl: './admin-auth-page.scss',
  template: `<main>
    <bx-auth-shell page>
      <a brand class="home" [href]="website()" [attr.aria-label]="'auth.backToWebsite' | transloco">
        <bx-logo class="logo" [label]="site()" />
      </a>
      <h1 heading>{{ heading() | transloco }}</h1>
      <ng-content />
      <ng-container links>
        <a class="website" [href]="website()">{{ 'auth.backToWebsite' | transloco }}</a>
        <bx-admin-language-menu />
        <bx-theme-toggle compact />
      </ng-container>
    </bx-auth-shell>
  </main>`,
})
export class AdminAuthPage {
  /** The text key of the heading. */
  public readonly heading = input.required<string>();

  protected readonly site = inject(AdminSite).name;
  protected readonly website = inject(AdminLanguage).website;

  constructor() {
    const title = inject(Title);
    const transloco = inject(TranslocoService);

    // `selectTranslate` waits for the catalogue of the language, so the tab never shows a raw key (issue 1040).
    combineLatest([toObservable(this.heading), toObservable(this.site), transloco.langChanges$])
      .pipe(
        switchMap(([heading, site, lang]) =>
          combineLatest([
            transloco.selectTranslate(heading, {}, lang),
            transloco.selectTranslate('admin.title', { site }, lang),
          ]),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(([heading, suffix]) => title.setTitle(`${heading} · ${suffix}`));
  }
}
