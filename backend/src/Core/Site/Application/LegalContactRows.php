<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/**
 * Final row structure before SSR (R-95-06). Only standalone operator placeholders in sibling table rows merge;
 * the mobile label and formatting survive, and a qualified WhatsApp label or other disclosure stays untouched.
 * The input is already sanitized. The added flag is inert: no value, URL or encoded contact is introduced.
 */
final class LegalContactRows
{
    public static function merge(string $html, bool $sameNumber): string
    {
        if (!$sameNumber || !str_contains($html, 'data-kind="mobile"')) {
            return $html;
        }
        $document = \Dom\HTMLDocument::createFromString('<!doctype html><html><body>' . $html . '</body></html>', \LIBXML_NOERROR);

        foreach ($document->querySelectorAll('table') as $table) {
            $mobile = $table->querySelector('span.bx-contact[data-kind="mobile"]:not([data-parts])');
            $whatsapp = $table->querySelector('span.bx-contact[data-kind="whatsapp"]:not([data-parts])');

            if (!$mobile instanceof \Dom\Element || !$whatsapp instanceof \Dom\Element) {
                continue;
            }
            $mobileRow = $mobile->parentElement?->parentElement;
            $whatsappRow = $whatsapp->parentElement?->parentElement;
            $label = $whatsappRow?->firstElementChild;

            if (!self::standalone($mobile) || !self::standalone($whatsapp)
                || !$mobileRow instanceof \Dom\Element || !$whatsappRow instanceof \Dom\Element
                || $mobileRow === $whatsappRow || $mobileRow->parentElement !== $whatsappRow->parentElement
                || !$label instanceof \Dom\Element || 0 !== $label->childElementCount || 'WhatsApp' !== trim($label->textContent ?? '')
            ) {
                continue;
            }
            $mobile->setAttribute('data-whatsapp', 'true');
            $whatsappRow->remove();
        }

        $body = $document->body;

        return $body instanceof \Dom\HTMLElement ? $body->innerHTML : $html;
    }

    private static function standalone(\Dom\Element $span): bool
    {
        $cell = $span->parentElement;
        $row = $cell?->parentElement;

        return $cell instanceof \Dom\Element && 'td' === $cell->localName && 1 === $cell->childElementCount
            && '' === trim($cell->textContent ?? '') && $row instanceof \Dom\Element && 'tr' === $row->localName
            && 2 === $row->childElementCount && $row->lastElementChild === $cell;
    }
}
