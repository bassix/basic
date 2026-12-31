<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure;

use App\Core\Shared\Application\ProjectNamespace;
use App\Core\Shared\Application\ProjectPrivacy;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Site\Domain\Settings;
use Symfony\Component\Config\Resource\FileResource;
use Symfony\Component\DependencyInjection\Compiler\CompilerPassInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\DependencyInjection\Definition;
use Symfony\Component\DependencyInjection\Reference;

final class ProjectPrivacyPass implements CompilerPassInterface
{
    private const int LIMIT = 262144;

    public function process(ContainerBuilder $container): void
    {
        $modules = (array) $container->getParameter('app.modules');
        $disclosures = $probes = [];

        // Inspect service registrations independently, including modules that claim privacy: none.
        foreach ($container->findTaggedServiceIds('app.project_service') as $tags) {
            foreach ($tags as $tag) {
                $id = $tag['module'] ?? null;
                $personal = array_key_exists('personal_data', $tag) ? $tag['personal_data'] : false;
                $host = $tag['provider'] ?? null;

                if (!is_string($id) || null === ProjectNamespace::nameOf($id) || !is_bool($personal)
                    || (array_key_exists('provider', $tag) ? !is_string($host) : !$personal) || [] !== array_diff(array_keys($tag), ['module', 'provider', 'personal_data'])) {
                    throw new \InvalidArgumentException('Invalid project service registration.');
                }
                $fragment = $modules[$id]['fragment'] ?? null;

                if (null === $fragment || ($personal && !($fragment['personal_data'] ?? false))
                    || (null !== $host && !in_array($host, $fragment['provider'], true))) {
                    throw new \InvalidArgumentException("Undeclared service use for $id.");
                }
            }
        }

        foreach ($modules as $id => $module) {
            if (!isset($module['fragment'])) {
                continue;
            }

            if (!is_string($id) || null === ProjectNamespace::nameOf($id)) {
                throw new \InvalidArgumentException('Invalid project privacy id.');
            }
            $root = $container->getParameter('kernel.project_dir') . '/../content/project/legal';
            $texts = [];

            foreach ($this->locales($container) as $locale) {
                if (!in_array($locale, Settings::LOCALES, true)) {
                    throw new \InvalidArgumentException("Unsupported privacy language for $id.");
                }
                $file = "$root/$locale/modules/$id.md";
                $text = is_file($file) && is_readable($file) && !is_link($file) && !is_link(dirname($file))
                    && !is_link("$root/$locale") && !is_link($root)
                    ? file_get_contents($file, length: self::LIMIT + 1) : false;

                if (false === $text || strlen($text) > self::LIMIT || !mb_check_encoding($text, 'UTF-8')
                    || 1 !== preg_match('/[\p{L}\p{N}]/u', $text) || str_contains($text, '<')
                    || str_contains($text, '{{') || 1 === preg_match('/^ {0,3}#(?:\s|$)/m', $text)) {
                    throw new \InvalidArgumentException("Missing or invalid privacy fragment for $id in $locale.");
                }
                $container->addResource(new FileResource($file));
                $texts[$locale] = trim($text);
            }
            $disclosures[$id] = ['texts' => $texts, 'providers' => $module['fragment']['provider']];
            $probes[$id] = new Reference($module['fragment']['probe']);
        }
        $container->getDefinition(ProjectPrivacy::class)
            ->setArgument('$disclosures', $container->getParameterBag()->escapeValue($disclosures))
            ->setArgument('$probes', $probes);
    }

    /** @return list<string> */
    private function locales(ContainerBuilder $container): array
    {
        $locales = $container->getParameter('app.locales');

        if ($container->hasParameter('app.project_privacy_locales') && 'test' === $container->getParameter('kernel.environment')) {
            $locales = $container->getParameter('app.project_privacy_locales');
            $container->getDefinition(ProjectPrivacy::class)->setArgument('$languages', new Definition(SiteLanguages::class, [$locales]));
        } elseif (!is_array($locales)) {
            // The starter parameter is JSON from APP_LOCALES. Resolving the nested env processor during
            // compilation would register a second, unused plain environment variable in Symfony.
            $json = $_SERVER['APP_LOCALES'] ?? $_ENV['APP_LOCALES'] ?? $container->getParameterBag()->all()['env(APP_LOCALES)'];
            $locales = is_string($json) ? json_decode($json, true, 4, JSON_THROW_ON_ERROR) : null;
        }

        if (!is_array($locales) || !array_is_list($locales) || [] === $locales) {
            throw new \InvalidArgumentException('Invalid project privacy languages.');
        }

        return $locales;
    }
}
