<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** The addresses of the contact form and its thanks page, kept in step with CORE_PAGE_SLUGS by ContactFormAdapterTest. */
final class ContactRoutes
{
    private const array FORM = [
        'en' => 'contact',
        'de' => 'kontakt',
        'pl' => 'kontakt',
        'fr' => 'contact',
        'es' => 'contacto',
        'nl' => 'contact',
        'it' => 'contatti',
    ];

    private const array THANKS = [
        'en' => 'contact/thanks',
        'de' => 'kontakt/danke',
        'pl' => 'kontakt/dziekujemy',
        'fr' => 'contact/merci',
        'es' => 'contacto/gracias',
        'nl' => 'contact/bedankt',
        'it' => 'contatti/grazie',
    ];

    public static function form(string $locale): string
    {
        return '/' . $locale . '/' . (self::FORM[$locale] ?? self::FORM['en']);
    }

    public static function thanks(string $locale): string
    {
        return '/' . $locale . '/' . (self::THANKS[$locale] ?? self::THANKS['en']);
    }
}
