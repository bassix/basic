<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Markdown;

use League\CommonMark\Environment\EnvironmentBuilderInterface;
use League\CommonMark\Event\DocumentParsedEvent;
use League\CommonMark\Extension\CommonMark\Node\Inline\Link;
use League\CommonMark\Extension\ExtensionInterface;

/**
 * A link whose title is `button` or `button secondary` becomes a button-styled link: `[Request a quote](/en/contact "button")`.
 * Markdown has no class syntax; the title is the only free text of a link, and it is consumed here (never rendered).
 * The class values are the fixed ones of `LinkAttributeSanitizer`, so an author chooses a variant, never a class name.
 */
final class ButtonLinkExtension implements ExtensionInterface
{
    private const array VARIANTS = [
        'button'           => 'bx-button',
        'button secondary' => 'bx-button bx-button-secondary',
    ];

    public function register(EnvironmentBuilderInterface $environment): void
    {
        $environment->addEventListener(DocumentParsedEvent::class, static function (DocumentParsedEvent $event): void {
            foreach ($event->getDocument()->iterator() as $node) {
                if ($node instanceof Link && null !== ($class = self::VARIANTS[strtolower(trim((string) $node->getTitle()))] ?? null)) {
                    $node->data->set('attributes/class', $class);
                    $node->setTitle(null);
                }
            }
        });
    }
}
