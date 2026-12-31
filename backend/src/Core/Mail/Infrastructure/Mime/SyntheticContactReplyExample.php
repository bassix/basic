<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Mime;

/** Localized, non-personal sample content for contact reply previews only. */
final class SyntheticContactReplyExample
{
    private const array EXAMPLES = [
        'en' => ['subject' => 'Re: Your enquiry', 'message' => "Hello Alex,\n\nThanks for getting in touch. I would be happy to help with your question.\n\nOn Tuesday, Alex wrote:\n> I am planning a small website for my studio.\n> Could you tell me about your services?\n\nKind regards,\nExample Studio"],
        'de' => ['subject' => 'Re: Ihre Anfrage', 'message' => "Hallo Alex,\n\nvielen Dank für Ihre Nachricht. Gern beantworte ich Ihre Frage.\n\nAm Dienstag schrieb Alex:\n> Ich plane eine kleine Website für mein Atelier.\n> Können Sie mir mehr über Ihr Angebot sagen?\n\nViele Grüße\nExample Studio"],
        'pl' => ['subject' => 'Re: Twoje pytanie', 'message' => "Dzień dobry, Alex!\n\nDziękuję za wiadomość. Chętnie odpowiem na Twoje pytanie.\n\nWe wtorek Alex napisał:\n> Planuję małą stronę dla mojego studia.\n> Czy możesz opowiedzieć o swojej ofercie?\n\nPozdrawiam\nExample Studio"],
        'fr' => ['subject' => 'Re : votre demande', 'message' => "Bonjour Alex,\n\nMerci pour votre message. Je serais ravi de répondre à votre question.\n\nMardi, Alex a écrit :\n> Je prépare un petit site pour mon atelier.\n> Pourriez-vous me parler de vos services ?\n\nBien cordialement,\nExample Studio"],
        'es' => ['subject' => 'Re: Tu consulta', 'message' => "Hola, Alex:\n\nGracias por tu mensaje. Con gusto responderé a tu consulta.\n\nEl martes, Alex escribió:\n> Estoy preparando una pequeña web para mi estudio.\n> ¿Podrías contarme qué servicios ofreces?\n\nUn saludo,\nExample Studio"],
        'nl' => ['subject' => 'Re: Je vraag', 'message' => "Hallo Alex,\n\nBedankt voor je bericht. Ik help je graag met je vraag.\n\nOp dinsdag schreef Alex:\n> Ik plan een kleine website voor mijn studio.\n> Kun je meer vertellen over je diensten?\n\nMet vriendelijke groet,\nExample Studio"],
        'it' => ['subject' => 'Re: La tua richiesta', 'message' => "Ciao Alex,\n\nGrazie per il tuo messaggio. Sarò felice di rispondere alla tua domanda.\n\nMartedì, Alex ha scritto:\n> Sto preparando un piccolo sito per il mio studio.\n> Potresti parlarmi dei tuoi servizi?\n\nUn saluto,\nExample Studio"],
    ];

    /** @return array{subject: string, message: string} */
    public static function forLocale(string $locale): array
    {
        return self::EXAMPLES[$locale] ?? self::EXAMPLES['en'];
    }
}
