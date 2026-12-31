<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Kept in step with CORE_PAGE_SLUGS, like the legal page addresses. No request headers enter mail links. */
final class AccountRoutes
{
    public const array ROOTS = [
        'en' => 'account',
        'de' => 'konto',
        'fr' => 'compte',
        'es' => 'cuenta',
        'it' => 'account',
        'nl' => 'account',
        'pl' => 'konto',
    ];

    public const array TASKS = [
        'sign-in' => [
            'en' => 'sign-in',
            'de' => 'anmelden',
            'fr' => 'connexion',
            'es' => 'iniciar-sesion',
            'it' => 'accedi',
            'nl' => 'inloggen',
            'pl' => 'logowanie',
        ],

        'register' => [
            'en' => 'register',
            'de' => 'registrieren',
            'fr' => 'inscription',
            'es' => 'registro',
            'it' => 'registrazione',
            'nl' => 'registreren',
            'pl' => 'rejestracja',
        ],

        'confirm' => [
            'en' => 'confirm-address',
            'de' => 'adresse-bestaetigen',
            'fr' => 'confirmer-adresse',
            'es' => 'confirmar-direccion',
            'it' => 'conferma-indirizzo',
            'nl' => 'bevestig-adres',
            'pl' => 'potwierdz-adres',
        ],

        'forgot' => [
            'en' => 'forgot-password',
            'de' => 'passwort-vergessen',
            'fr' => 'mot-de-passe-oublie',
            'es' => 'olvide-mi-contrasena',
            'it' => 'password-dimenticata',
            'nl' => 'wachtwoord-vergeten',
            'pl' => 'nie-pamietam-hasla',
        ],

        'reset' => [
            'en' => 'reset-password',
            'de' => 'passwort-zuruecksetzen',
            'fr' => 'reinitialiser-mot-de-passe',
            'es' => 'restablecer-contrasena',
            'it' => 'reimposta-password',
            'nl' => 'wachtwoord-herstellen',
            'pl' => 'zresetuj-haslo',
        ],

        'invite' => [
            'en' => 'invitation',
            'de' => 'einladung',
            'fr' => 'invitation',
            'es' => 'invitacion',
            'it' => 'invito',
            'nl' => 'uitnodiging',
            'pl' => 'zaproszenie',
        ],

    ];

    private const array EMAIL_CONFIRMATION_SLUGS = [
        'en' => 'confirm-email',
        'de' => 'e-mail-bestaetigen',
        'fr' => 'confirmer-e-mail',
        'es' => 'confirmar-correo',
        'it' => 'conferma-e-mail',
        'nl' => 'bevestig-e-mail',
        'pl' => 'potwierdz-e-mail',
    ];

    public static function path(string $locale, string $task): string
    {
        $root = self::ROOTS[$locale] ?? throw new \InvalidArgumentException('Unknown account language.');
        $slugs = 'confirm-email' === $task ? self::EMAIL_CONFIRMATION_SLUGS : (self::TASKS[$task] ?? []);
        $slug = $slugs[$locale] ?? throw new \InvalidArgumentException('Unknown account task.');

        return '/' . $locale . '/' . $root . '/' . $slug;
    }
}
