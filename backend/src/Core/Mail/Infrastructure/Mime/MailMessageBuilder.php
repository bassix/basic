<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Mime;

use App\Core\Mail\Application\BulkMailContent;
use App\Core\Mail\Application\BusinessMailKinds;
use App\Core\Mail\Application\MailContentRenderer;
use App\Core\Mail\Application\MailProof;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MessageId;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Domain\HttpsUrl;
use App\Core\Shared\Domain\PublicBaseUrl;
use Symfony\Component\Mailer\Envelope;
use Symfony\Component\Mime\Address;
use Symfony\Component\Mime\Email;
use Twig\Environment;

/**
 * Renders a MailIntent into a message with the Mime API only (R-95-50, R-95-52, R-95-53): `From` is the snapshotted
 * sender, the envelope sender the bounce address, the one recipient the intent's address; internal roles get the
 * request's `replyTo` (the visitor), the role `visitor` gets the public reply address; no Cc, Bcc or header comes from
 * a field. Templates `mail/<context>/<occasion>.<locale>.{html,txt}.twig` (fallback `en`) extend the base layout; the subject is
 * the `subject` block of the text template, stripped of CR and LF. Fields reach the templates as plaintext and are
 * escaped by Twig; the sealed fields of SEALED are opened here and nowhere else, any other field stays as it came; branding colours are checked against `#rrggbb` and the logo URL against `https://` first.
 */
final readonly class MailMessageBuilder implements MailContentRenderer
{
    public const string FALLBACK_LOCALE = 'en';

    /** The mail kind (occasion) of campaign mail; the only one that carries the unsubscribe headers. */
    public const string BULK = 'newsletter';

    /** Required roles; email-rules.mjs REQUIRED_COLOURS lists the same eight. */
    private const array TOKEN_COLOURS = ['background', 'surface', 'surface-container-lowest', 'on-surface', 'on-surface-variant', 'primary', 'on-primary', 'outline-variant'];
    private const array TOKEN_DARK_COLOURS = ['background', 'surface-container-low', 'surface-container', 'on-surface', 'on-surface-variant', 'outline-variant'];
    private const int SUBJECT_LENGTH = 200;

    /**
     * The single validation rule of the e-mail tokens. `yarn tokens:build` applies the same patterns and limits
     * (frontend/tools/tokens/email-rules.mjs); change both together. Both run the cases of email-rules.cases.json. `\z`, not `$`, so a trailing newline is refused.
     */
    private const string COLOUR_PATTERN = '/^#[0-9a-f]{6}\z/';
    private const string FONT_PATTERN = "/^[A-Za-z0-9 ,'-]{1,200}\\z/";
    private const int RADIUS_MAX = 32;

    /**
     * The fields each occasion seals (R-95-35), named by the sender, never guessed from the value: a visitor's text may
     * start with FieldSealer::PREFIX too. Such a field must be sealed; an unsealed or foreign value fails the mail.
     */
    private const array SEALED = [
        'account-email-change' => ['link'],
        'account-confirm'      => ['link'],
        'account-invitation'   => ['link'],
        'account-reactivated'  => ['link'],
        'staff-access-granted' => ['link'],
        'account-exists'       => ['link'],
        'account-exists-staff' => [],
        'account-closed'       => [],
        'invitation'           => ['link'],
        'contact-assignment'   => ['link'],
        'password-reset'       => ['link'],
        'newsletter_confirm'   => ['link'],
    ];

    private ContactReplyFormatter $contactReplyFormatter;

    /** @param string $emailTokensFile the generated e-mail token set of the checkout (yarn tokens:build); default design/tokens.email.json next to backend/ */
    public function __construct(private Environment $twig, private FieldSealer $sealer, private string $publicBaseUrl = '', private string $emailTokensFile = '', private ?BulkMailContent $bulkContent = null, private int $logoVersion = 1, private ?MailProof $proof = null)
    {
        $this->contactReplyFormatter = new ContactReplyFormatter();
    }

    /** @throws \InvalidArgumentException when the intent carries no restorable payload or a sealed field cannot be opened */
    public function build(MailIntent $intent): RenderedMail
    {
        $payload = $intent->payload();
        $sender = \is_array($payload['sender'] ?? null) ? $payload['sender'] : [];
        $from = \is_string($sender['from'] ?? null) ? $sender['from'] : '';
        $fromName = \is_string($sender['fromName'] ?? null) ? $sender['fromName'] : '';

        if (!\is_array($payload['request'] ?? null) || !MailConfiguration::isAddress($from)) {
            throw new \InvalidArgumentException('The mail intent carries no restorable payload.');
        }
        $request = NotificationRequest::fromArray($payload['request']);
        $bounce = \is_string($sender['bounce'] ?? null) && MailConfiguration::isAddress($sender['bounce']) ? $sender['bounce'] : $from;
        $publicReply = \is_string($sender['publicReply'] ?? null) && MailConfiguration::isAddress($sender['publicReply']) ? $sender['publicReply'] : $from;
        $rendered = $this->render($request, $sender);
        $email = new Email()
            ->from(new Address($from, $fromName))
            ->to(new Address($intent->address))
            ->subject($rendered['subject'])
            ->text($rendered['text'])
            ->html($rendered['html']);
        $email->getHeaders()->addIdHeader('Message-ID', trim($this->messageId($intent, $from), '<>'));
        $email->getHeaders()->addDateHeader('Date', $intent->createdAt);
        $email->getHeaders()->addTextHeader('X-Basic-Intent', $intent->id);

        if ($this->proof instanceof MailProof) {
            $email->getHeaders()->addTextHeader(MailProof::HEADER, $this->proof->of($intent->id));
        }

        $this->addUnsubscribeHeaders($email, $request);

        if (null !== $intent->inReplyTo) {
            $reference = trim($intent->inReplyTo, '<>');
            $email->getHeaders()->addIdHeader('In-Reply-To', $reference);
            $email->getHeaders()->addIdHeader('References', $reference);
        }
        $replyTo = 'visitor' === $request->role ? ('closed' === ($sender['replyMode'] ?? 'allowed') ? null : $publicReply) : $request->replyTo;

        if (null !== $replyTo) {
            $email->replyTo(new Address($replyTo));
        }

        return new RenderedMail($email, new Envelope(new Address($bounce), [new Address($intent->address)]));
    }

    public function envelope(MailIntent $intent): Envelope
    {
        $sender = $intent->payload()['sender'] ?? null;
        $from = \is_array($sender) && \is_string($sender['from'] ?? null) ? $sender['from'] : '';
        $bounce = \is_array($sender) && \is_string($sender['bounce'] ?? null) && MailConfiguration::isAddress($sender['bounce']) ? $sender['bounce'] : $from;

        if (!MailConfiguration::isAddress($bounce)) {
            throw new \InvalidArgumentException('The mail intent carries no restorable envelope.');
        }

        return new Envelope(new Address($bounce), [new Address($intent->address)]);
    }

    /** @param array<string,mixed> $policy
     * @return array{subject: string, html: string, text: string} shared by delivery and synthetic admin previews (#697)
     */
    public function render(NotificationRequest $request, array $policy = []): array
    {
        $context = $this->context($request, $policy);
        $text = $this->twig->load($this->template($request, 'txt'));
        $subject = $text->hasBlock('subject', $context) ? $text->renderBlock('subject', $context) : $request->branding->siteName;
        $subject = mb_substr(trim((string) preg_replace('/[\r\n]+/', ' ', $subject)), 0, self::SUBJECT_LENGTH);
        // The layout heading is the subject without a trailing " – <site name>"; contact-reply and newsletter carry none (#1366).
        $context['heading'] = \in_array($request->occasion, ['contact-reply', self::BULK], true)
            ? ''
            : trim((string) preg_replace('/\s*[–—|:-]\s*' . preg_quote($request->branding->siteName, '/') . '\z/u', '', $subject));

        return [
            'subject' => $subject,
            'html'    => $this->twig->render($this->template($request, 'html'), $context),
            'text'    => $text->render($context),
        ];
    }

    /**
     * Every try of a mail carries the same Message-ID, whatever was set in between: a receiver tells a second copy by it. A
     * subject without a Message-ID is the trace of a try before the outbox kept both.
     */
    private function messageId(MailIntent $intent, string $from): string
    {
        return $intent->messageId() ?? (null === $intent->subject() ? MessageId::of($intent->id, $from, $this->publicBaseUrl) : MessageId::old($intent->id));
    }

    /**
     * RFC 2369 and RFC 8058 (R-30-03): only mail of the kind `newsletter` carries `List-Unsubscribe` with the https
     * target of the recipient's own link and the one-click post marker. The link is fixed by the sender in the field
     * `unsubscribeUrl`; a newsletter without a valid https link is refused. Internal test mail has only inert links,
     * so it carries no one-click unsubscribe headers (and works on a native HTTP stack).
     */
    private function addUnsubscribeHeaders(Email $email, NotificationRequest $request): void
    {
        if (self::BULK !== $request->occasion || 'admin-test' === $request->role) {
            return;
        }
        $url = $request->fields['unsubscribeUrl'] ?? '';
        $host = parse_url($url, PHP_URL_HOST);

        // Not HttpsUrl: that rule keeps digit runs out of public text, and a random unsubscribe token may contain them.
        if (\strlen($url) > 500 || 1 !== preg_match('/^https:\/\/[A-Za-z0-9\-._~:\/?#!$&()*+,;=%]+$/D', $url) || !\is_string($host) || str_contains($url, '@')) {
            throw new \InvalidArgumentException('A newsletter mail needs an https unsubscribe link.');
        }
        $email->getHeaders()->addTextHeader('List-Unsubscribe', '<' . $url . '>');
        $email->getHeaders()->addTextHeader('List-Unsubscribe-Post', 'List-Unsubscribe=One-Click');
    }

    /**
     * The fixed values of the templates (R-95-53) from the generated e-mail token set, so a build-out's brand reaches
     * its mails. Checked like the branding colours; keys use underscores for Twig (`mail.colors.on_surface`). The
     * file is build output, never user input.
     *
     * @return array{colors: array<string,string>, colorsDark: array<string,string>, logoHeight: int, logoWidth: int|null, type: array<string, array{size: int, lineHeight: int, weight: int}>, space: array<int, int>, fontFamily: string, width: int, radius: int}
     */
    private function emailTokens(): array
    {
        $file = '' !== $this->emailTokensFile ? $this->emailTokensFile : \dirname(__DIR__, 6) . '/design/tokens.email.json';
        $data = json_decode((string) @file_get_contents($file), true);

        if (!\is_array($data) || !\is_array($data['colors'] ?? null)) {
            throw new MailTokensInvalid(\sprintf('The e-mail token set "%s" is missing or invalid; run yarn tokens:build in frontend/.', $file));
        }
        $palettes = [];

        foreach (['colors' => self::TOKEN_COLOURS, 'colorsDark' => self::TOKEN_DARK_COLOURS] as $palette => $roles) {
            foreach ($roles as $role) {
                $value = $data[$palette][$role] ?? null;

                if (!\is_string($value) || 1 !== preg_match(self::COLOUR_PATTERN, $value)) {
                    throw new MailTokensInvalid(\sprintf('The e-mail token "%s.%s" in "%s" is not a #rrggbb colour.', $palette, $role, $file));
                }
                $palettes[$palette][str_replace('-', '_', $role)] = $value;
            }
        }
        $logoHeight = $this->integral($data['logoHeight'] ?? null);

        if (48 !== $logoHeight) {
            throw new MailTokensInvalid(\sprintf('The e-mail token "logoHeight" in "%s" must be 48.', $file));
        }
        $logoWidth = $this->integral($data['logoWidth'] ?? null);

        if (isset($data['logoWidth']) && (null === $logoWidth || $logoWidth < 1 || $logoWidth > 576)) {
            throw new MailTokensInvalid(\sprintf('The e-mail token "logoWidth" in "%s" is not an integer from 1 to 576.', $file));
        }
        $whole = function (mixed $value, string $name, int $min, int $max) use ($file): int {
            $number = $this->integral($value);

            if (null === $number || $number < $min || $number > $max) {
                throw new MailTokensInvalid(\sprintf('The e-mail token "%s" in "%s" is not an integer from %d to %d.', $name, $file, $min, $max));
            }

            return $number;
        };
        $type = [];

        foreach (['headline-4', 'headline-6', 'title'] as $style) {
            $type[$style] = [
                'size'       => $whole($data['type'][$style]['size'] ?? null, "type.$style.size", 1, 96),
                'lineHeight' => $whole($data['type'][$style]['lineHeight'] ?? null, "type.$style.lineHeight", 1, 160),
                'weight'     => $whole($data['type'][$style]['weight'] ?? null, "type.$style.weight", 100, 900),
            ];
        }
        $space = [];

        foreach ([1, 2, 3, 4, 6, 8] as $step) {
            $space[$step] = $whole($data['space'][(string) $step] ?? null, "space.$step", 0, 96);
        }
        $font = $data['fontFamily'] ?? null;
        $width = $this->integral($data['width'] ?? null);
        $radius = $this->integral($data['radius'] ?? null);

        if (!\is_string($font) || 1 !== preg_match(self::FONT_PATTERN, $font)) {
            throw new MailTokensInvalid(\sprintf('The e-mail token "fontFamily" in "%s" is not 1 to 200 letters, digits, spaces, commas, apostrophes or hyphens.', $file));
        }

        if (null === $width || $width < 320 || $width > 1000) {
            throw new MailTokensInvalid(\sprintf('The e-mail token "width" in "%s" is not an integer from 320 to 1000.', $file));
        }

        if (null === $radius || $radius < 0 || $radius > self::RADIUS_MAX) {
            throw new MailTokensInvalid(\sprintf('The e-mail token "radius" in "%s" is not an integer from 0 to %d.', $file, self::RADIUS_MAX));
        }

        return ['colors' => $palettes['colors'], 'colorsDark' => $palettes['colorsDark'], 'logoHeight' => $logoHeight, 'logoWidth' => $logoWidth, 'type' => $type, 'space' => $space, 'fontFamily' => $font, 'width' => $width, 'radius' => $radius];
    }

    /** A whole number, whether JSON spelled it `680` or `680.0` (JavaScript cannot tell them apart); anything else is null. */
    private function integral(mixed $value): ?int
    {
        if (\is_float($value) && floor($value) === $value && abs($value) < 1e9) {
            return (int) $value;
        }

        return \is_int($value) ? $value : null;
    }

    private function template(NotificationRequest $request, string $format): string
    {
        $stem = BusinessMailKinds::templateStem($request->occasion);
        $localized = $this->leaf($stem, $request->occasion, $request->locale, $format);

        if (self::FALLBACK_LOCALE === $request->locale || $this->twig->getLoader()->exists($localized)) {
            return $localized;
        }

        return $this->leaf($stem, $request->occasion, self::FALLBACK_LOCALE, $format);
    }

    private function leaf(string $stem, string $occasion, string $locale, string $format): string
    {
        // Only project overrides can still have the former flat name.
        $legacy = \sprintf('mail/%s.%s.%s.twig', $occasion, $locale, $format);

        return $stem === $occasion || $this->twig->getLoader()->exists($legacy)
            ? $legacy
            : \sprintf('mail/%s.%s.%s.twig', $stem, $locale, $format);
    }

    /**
     * The origin (scheme, host, port) of the configured `APP_PUBLIC_BASE_URL`, whatever its scheme, so a template may
     * accept the links of the site itself in a development stack on http; null when the value is not an http(s) URL.
     * The https requirement of production is checked by `make doctor`.
     */
    private function publicOrigin(): ?string
    {
        $parts = parse_url($this->publicBaseUrl);

        if (!\is_array($parts) || !isset($parts['scheme'], $parts['host']) || !\in_array(strtolower($parts['scheme']), ['http', 'https'], true) || isset($parts['user']) || isset($parts['query']) || isset($parts['fragment'])) {
            return null;
        }

        return strtolower($parts['scheme']) . '://' . $parts['host'] . (isset($parts['port']) ? ':' . $parts['port'] : '');
    }

    /** @param array<string,mixed> $policy
     * @return array<string, mixed> the template contract: branding with checked values, plaintext fields, locale, role, occasion
     */
    private function context(NotificationRequest $request, array $policy = []): array
    {
        $branding = $request->branding;
        $colour = static fn (?string $value, string $default): string => null !== $value && 1 === preg_match('/^#[0-9a-f]{6}\z/i', $value) ? strtolower($value) : $default;
        $tokens = $this->emailTokens(); // the primary token is used when the snapshot carries no valid colour
        $primary = $colour($branding->primary, $tokens['colors']['primary']);
        $logo = null !== $branding->logoUrl && HttpsUrl::isValid($branding->logoUrl)
            ? $branding->logoUrl
            : (PublicBaseUrl::isValid($this->publicBaseUrl) ? rtrim($this->publicBaseUrl, '/') . '/assets/brand/mail/logo.png?v=' . $this->logoVersion : null);
        $ownLogo = null === $branding->logoUrl || !HttpsUrl::isValid($branding->logoUrl); // the brand-set file has a known width, a snapshot logo does not
        $fields = $this->opened($request);
        $contactReply = 'contact-reply' === $request->occasion && 'visitor' === $request->role
            ? $this->contactReplyFormatter->format($fields['message'] ?? '')
            : null;
        $signature = \is_array($policy['signature'] ?? null) && \is_string($policy['signature'][$request->locale] ?? null) ? $policy['signature'][$request->locale] : '';
        $mode = 'closed' === ($policy['replyMode'] ?? 'allowed') ? 'closed' : 'allowed';
        $notices = [
            'en' => ['allowed' => 'You can reply to this message directly.', 'closed' => 'This mailbox is not monitored. Please use the public contact options below.'],
            'de' => ['allowed' => 'Sie können direkt auf diese Nachricht antworten.', 'closed' => 'Dieses Postfach wird nicht betreut. Bitte nutzen Sie die öffentlichen Kontaktmöglichkeiten unten.'],
            'pl' => ['allowed' => 'Na tę wiadomość można odpowiedzieć bezpośrednio.', 'closed' => 'Ta skrzynka nie jest monitorowana. Proszę skorzystać z publicznych danych kontaktowych poniżej.'],
            'fr' => ['allowed' => 'Vous pouvez répondre directement à ce message.', 'closed' => 'Cette boîte mail n’est pas surveillée. Utilisez les coordonnées publiques ci-dessous.'],
            'es' => ['allowed' => 'Puede responder directamente a este mensaje.', 'closed' => 'Este buzón no se supervisa. Utilice los datos de contacto públicos de abajo.'],
            'nl' => ['allowed' => 'U kunt rechtstreeks op dit bericht antwoorden.', 'closed' => 'Deze mailbox wordt niet bewaakt. Gebruik de openbare contactgegevens hieronder.'],
            'it' => ['allowed' => 'Può rispondere direttamente a questo messaggio.', 'closed' => 'Questa casella non è monitorata. Utilizzi i contatti pubblici qui sotto.'],
        ];

        return [
            'mail'         => $tokens,
            'publicOrigin' => $this->publicOrigin(),
            'branding'     => [
                'siteName'  => $branding->siteName,
                'primary'   => $primary,
                'secondary' => $colour($branding->secondary, $primary),
                'tertiary'  => $colour($branding->tertiary, $primary),
                'logoUrl'   => $logo,
                'logoWidth' => $ownLogo ? $tokens['logoWidth'] : null,
            ],
            'footer' => $branding->operatorFooter?->view($request->locale),
            'fields' => $fields,
            // The one value a template may print unescaped (`newsletter.html`): sanitized by the Newsletter context, never taken from `fields`.
            'newsletter'   => self::BULK === $request->occasion ? $this->bulkContent?->resolve($request) : null,
            'contactReply' => $contactReply,
            'locale'       => $request->locale,
            'role'         => $request->role,
            'occasion'     => $request->occasion,
            'signature'    => $signature,
            'replyNotice'  => 'visitor' === $request->role ? $notices[$request->locale][$mode] : null,
        ];
    }

    /** @return array<string, mixed> */
    private function opened(NotificationRequest $request): array
    {
        $fields = $request->fields;

        foreach (self::SEALED[$request->occasion] ?? [] as $name) {
            $fields[$name] = $this->sealer->open(\is_string($fields[$name] ?? null) ? $fields[$name] : '');
        }

        return $fields;
    }
}
