<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaUsageProvider;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Site\Application\ShareImageSetting;
use App\Core\Site\Application\SiteBrandReader;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

final readonly class SettingsMediaUsages implements MediaUsageProvider
{
    private const array LABELS = [
        'en' => 'Default share image', 'de' => 'Standard-Vorschaubild',
        'fr' => 'Image de partage par défaut', 'es' => 'Imagen predeterminada para compartir',
        'it' => 'Immagine di condivisione predefinita', 'nl' => 'Standaardafbeelding voor delen',
        'pl' => 'Domyślny obraz do udostępniania',
    ];

    public function __construct(private ShareImageSetting $setting, private EntityManagerInterface $entities, private AuthorizationCheckerInterface $authorization, private SiteBrandReader $site, private RequestStack $requests)
    {
    }

    public function usages(string $assetId, bool $permittedOnly = true): array
    {
        if ($permittedOnly && !$this->authorization->isGranted('settings.identity.read')) {
            return [];
        }
        $key = $this->setting->key();
        $locale = $this->requests->getCurrentRequest()?->query->getString('locale', ($this->site)()->defaultLocale ?? 'en') ?? 'en';
        $id = null === $key ? null : $this->entities->createQueryBuilder()->select('a.id')->from(MediaAsset::class, 'a')
            ->where('a.id = :id AND a.key = :key')->setParameter('id', $assetId)->setParameter('key', $key)->getQuery()->getOneOrNullResult();

        return null === $id ? [] : [['type' => 'site_settings', 'id' => '1', 'label' => $permittedOnly ? (self::LABELS[$locale] ?? self::LABELS['en']) : hash('sha256', (string) $key), 'href' => '/admin/settings/identity']];
    }
}
