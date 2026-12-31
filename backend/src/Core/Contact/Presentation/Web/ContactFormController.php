<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Web;

use App\Core\Contact\Application\ContactRoutes;
use App\Core\Contact\Application\ContactSubmissionValidator;
use App\Core\Contact\Application\SubmitContactRequest;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\NonceSource;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpFoundation\Session\Session;
use Symfony\Component\HttpFoundation\Session\Storage\MockArraySessionStorage;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Csrf\CsrfToken;
use Symfony\Component\Security\Csrf\CsrfTokenManagerInterface;
use Twig\Environment;

/**
 * The HTML adapter of the contact form for visitors without JavaScript (R-31-11, R-95-38): the server-rendered form of
 * `/{locale}/contact` posts here as `application/x-www-form-urlencoded`. The adapter checks the stateless CSRF token
 * (id `contact`, decided by Sec-Fetch-Site, Origin or Referer, no session), maps the native field values and hands the
 * same Submission to the same use case as `POST /api/contact`, so honeypot, token, limits, budgets and validation are
 * shared and counted once. Success, honeypot and too fast answer the identical 303 to the SSR thanks page (R-95-10);
 * a refusal re-renders the form with the input kept (never the honeypot) and a fresh token of the same `ts0`, a limit
 * with the wait. Every answer is `no-store` and carries the security headers with a CSP nonce for the one `<style>`.
 */
final readonly class ContactFormController
{
    public const string CSRF_TOKEN_ID = 'contact';
    public const string CSRF_FIELD = '_token';
    public const int MAX_BODY_BYTES = 65536;

    /** The remembered choice of the language switch, as the website reads it (LANGUAGE_COOKIE in locales.ts). */
    private const string LANGUAGE_COOKIE = 'bx_lang';

    private const array LIMITS = [
        'name'    => [ContactSubmissionValidator::NAME_MIN, ContactSubmissionValidator::NAME_MAX],
        'subject' => [0, ContactSubmissionValidator::SUBJECT_MAX],
        'message' => [ContactSubmissionValidator::MESSAGE_MIN, ContactSubmissionValidator::MESSAGE_MAX],
    ];

    public function __construct(
        private SubmitContactRequest $submit,
        private FormTokens $tokens,
        private CsrfTokenManagerInterface $csrf,
        private ReadContactFormSite $site,
        private NonceSource $nonces,
        private Environment $twig,
        #[Autowire('%app.contact.require_acknowledgement%')]
        private bool $requireAcknowledgement = false,
    ) {
    }

    /** Never a form, never a state change: the SSR page of the visitor's language renders the form (R-31-11). */
    #[Route('/contact', name: 'contact_form', methods: ['GET'])]
    public function form(Request $request): Response
    {
        return $this->seeOther(ContactRoutes::form($this->visitorLocale($request)) . $this->search($request));
    }

    #[Route('/contact/thanks', name: 'contact_thanks', methods: ['GET'])]
    public function thanks(Request $request): Response
    {
        return $this->seeOther(ContactRoutes::thanks($this->visitorLocale($request)) . $this->search($request));
    }

    #[Route('/contact', name: 'contact_submit', methods: ['POST'])]
    public function submit(Request $request): Response
    {
        return $this->answer($request, function (Submission $submission): void {
            ($this->submit)($submission);
        });
    }

    /** For a form that came while the database is away, before anybody could take it: the same checks, and the form comes back. */
    public function away(Request $request): Response
    {
        // The CSRF check looks for an earlier session, and the stored ones are in the database. The form needs none: origin and token decide.
        $request->setSession(new Session(new MockArraySessionStorage()));

        return $this->answer($request, static fn (): never => throw new Rejected(Rejection::StoreUnavailable, SubmitContactRequest::RETRY_AFTER));
    }

    /** @param \Closure(Submission): void $submit */
    private function answer(Request $request, \Closure $submit): Response
    {
        // All the answers below need of the site; after this line no answer asks the database.
        $site = ($this->site)();
        $fields = $request->request->all();
        $locale = \in_array($fields['locale'] ?? null, $site->locales, true) ? $fields['locale'] : $site->defaultLocale;

        // A body of another type answers 415; a bare POST without a body carries no token and falls to the CSRF check (403).
        $type = trim((string) $request->headers->get('Content-Type'));

        if ('' !== $type && 1 !== preg_match('~^application/x-www-form-urlencoded\s*(?:;|$)~i', $type)) {
            return $this->notice($site, $locale, Response::HTTP_UNSUPPORTED_MEDIA_TYPE, 'unsupported');
        }

        if ((int) $request->headers->get('Content-Length', '0') > self::MAX_BODY_BYTES) {
            return $this->notice($site, $locale, Response::HTTP_REQUEST_ENTITY_TOO_LARGE, 'unsupported');
        }
        $csrf = $fields[self::CSRF_FIELD] ?? '';

        // The stateless manager also accepts any value of 24 characters or more as a double-submit token when the origin
        // matches; the HTML form never posts one, so only the exact token value of the id passes (R-95-38).
        if (!\is_string($csrf) || !hash_equals($this->csrf->getToken(self::CSRF_TOKEN_ID)->getValue(), $csrf)
            || !$this->csrf->isTokenValid(new CsrfToken(self::CSRF_TOKEN_ID, $csrf))) {
            return $this->notice($site, $locale, Response::HTTP_FORBIDDEN, 'forbidden');
        }
        unset($fields[self::CSRF_FIELD]);
        // The checkbox posts `on`; the use case knows only the JSON `true` (R-31-02).
        $fields['consent'] = \in_array($fields['consent'] ?? null, ['on', 'true', '1'], true);
        $submission = Submission::fromRequest($request, FormTokens::CONTACT, $fields);

        try {
            $submit($submission);
        } catch (Rejected $rejected) {
            return $this->again($site, $locale, $fields, $submission->token, $rejected);
        }

        return $this->seeOther(ContactRoutes::thanks($locale));
    }

    /**
     * The page after every refusal of a submission: the form with the visitor's values (the honeypot stays empty) and a fresh
     * token that keeps `ts0` while the old signature is valid (an expired token qualifies, R-95-11). 422 has one text per
     * refused field; 429 (a limit or the mail budget) and 503 say when to send the same form again (#3012).
     *
     * @param array<string, mixed> $fields
     */
    private function again(ContactFormSite $site, string $locale, array $fields, ?FormToken $old, Rejected $rejected): Response
    {
        $errors = [];

        foreach ($rejected->violations as ['field' => $field, 'code' => $code]) {
            [$min, $max] = self::LIMITS[$field] ?? [0, 0];
            $errors[$field] = [
                'key' => match (true) {
                    'consent' === $field => 'error.consent', 'email' === $field && 'invalid' === $code => 'error.email', default => 'error.' . $code
                },
                'args' => ['{{min}}' => $min, '{{max}}' => $max],
            ];
        }
        $strings = static fn (array $values): array => array_filter($values, static fn (mixed $value, mixed $key): bool => \is_string($key) && \is_string($value), \ARRAY_FILTER_USE_BOTH);

        [$status, $notice] = match ($rejected->reason) {
            Rejection::RateLimited      => [Response::HTTP_TOO_MANY_REQUESTS, 'limited'],
            Rejection::StoreUnavailable => [Response::HTTP_SERVICE_UNAVAILABLE, 'failed'],
            Rejection::Validation       => [Response::HTTP_UNPROCESSABLE_ENTITY, null],
            default                     => [Response::HTTP_UNPROCESSABLE_ENTITY, 'expired'],
        };
        $response = $this->render('contact/form.html.twig', $site, $locale, $status, [
            'values'                 => $strings(array_intersect_key($fields, ['name' => 1, 'email' => 1, 'subject' => 1, 'message' => 1])),
            'declared'               => $site->extraFields,
            'extra'                  => $strings(\is_array($fields['extra'] ?? null) ? $fields['extra'] : []),
            'consent'                => true === $fields['consent'],
            'requireAcknowledgement' => $this->requireAcknowledgement,
            'errors'                 => $errors,
            'notice'                 => $notice,
            'minutes'                => (int) ceil($rejected->retryAfter / 60),
            'token'                  => $this->tokens->issue(FormTokens::CONTACT, $old),
            'csrf'                   => $this->csrf->getToken(self::CSRF_TOKEN_ID)->getValue(),
        ]);

        if ($rejected->retryAfter > 0) {
            $response->headers->set('Retry-After', (string) $rejected->retryAfter);
        }

        return $response;
    }

    private function notice(ContactFormSite $site, string $locale, int $status, string $kind): Response
    {
        return $this->render('contact/notice.html.twig', $site, $locale, $status, ['kind' => $kind]);
    }

    /** @param array<string, mixed> $context */
    private function render(string $template, ContactFormSite $site, string $locale, int $status, array $context): Response
    {
        $nonce = $this->nonces->generate();
        $html = $this->twig->render($template, $context + ['locale' => $locale, 'contactPath' => ContactRoutes::form($locale), 'nonce' => $nonce, 'siteName' => $site->name]);

        return $this->secure(new Response($html, $status), $nonce);
    }

    /**
     * The language of the visitor as the website decides it: the remembered choice, else the best match of
     * Accept-Language, else the default. One redirect leads to the localized address (#3036).
     */
    private function visitorLocale(Request $request): string
    {
        $site = ($this->site)();
        $chosen = $request->cookies->all()[self::LANGUAGE_COOKIE] ?? null;

        if (\is_string($chosen) && \in_array($chosen, $site->locales, true)) {
            return $chosen;
        }

        // Without a match Symfony answers the first offered locale, so the default goes first (R-31-03).
        return $request->getPreferredLanguage(array_values(array_unique([$site->defaultLocale, ...$site->locales]))) ?? $site->defaultLocale;
    }

    /** The parameters of the address as they were sent, for example those of a campaign. */
    private function search(Request $request): string
    {
        $query = (string) $request->server->get('QUERY_STRING');

        return '' === $query ? '' : '?' . $query;
    }

    /** Without a body: a parameter of the address stands in Location only, as in the redirects of the rendering server. */
    private function seeOther(string $target): Response
    {
        return $this->secure(new Response('', Response::HTTP_SEE_OTHER, ['Location' => $target]), null);
    }

    /** The page's CSP names the nonce of its one `<style>`; the other headers come from ContactPageHeadersListener. */
    private function secure(Response $response, ?string $nonce): Response
    {
        $response->headers->set('Cache-Control', 'no-store');
        $response->headers->set('Content-Security-Policy', null === $nonce
            ? ContactPageHeadersListener::CLOSED_CSP
            : "default-src 'none'; style-src 'nonce-" . $nonce . "'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");

        return $response;
    }
}
