<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Media\Application\MediaPublication;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Uid\Uuid;

/** The existing Media publication port owns inventory, release CAS and scheduled per-file authority. */
final readonly class PublicationMedia
{
    public function __construct(#[Autowire(service: 'app.content.public_blocks')] private PublicBlocks $blocks, private MediaPublication $media, private MediaReferences $public, private AuthorizationCheckerInterface $authorization)
    {
    }

    /** @param array<string,mixed> $page
     * @param array<string,list<array<string,mixed>>> $contents
     *
     * @return array<string,list<array<string,string>>> */
    public function uses(array $page, array $contents, string $locale): array
    {
        $uses = [];

        if (is_string($page['teaser_media_id'])) {
            $uses[strtolower($page['teaser_media_id'])][] = ['place' => 'teaser', 'locale' => $locale];
        }

        foreach ($contents as $id => $rows) {
            $objects = PublicationDrafts::objects($rows);

            foreach ($this->blocks->mediaIdsOf($objects, $locale) as $image) {
                $uses[strtolower($image)][] = ['place' => 'block', 'locale' => $locale, 'contentId' => $id];
            }
        }
        ksort($uses);

        return $uses;
    }

    /** @param array<string,list<array<string,string>>> $uses
     * @return array{references:list<array<string,mixed>>,truncated:bool} */
    public function describe(array $uses): array
    {
        ksort($uses);
        $references = [];
        $inventory = $this->media->inspectMany(array_keys($uses));

        foreach ($uses as $id => $places) {
            $item = $inventory[$id];

            if ('released' === $item['state']) {
                continue;
            }

            if (200 === count($references)) {
                return ['references' => $references, 'truncated' => true];
            }
            $references[] = ['id' => $id, 'version' => $item['version'], 'state' => $item['state'], 'usedIn' => array_values(array_unique($places, SORT_REGULAR)), 'asset' => $item['asset']];
        }

        return ['references' => $references, 'truncated' => false];
    }

    /** @return array<string,int> */
    public function input(mixed $input, bool $trusted = false): array
    {
        if (!is_array($input) || !array_is_list($input) || count($input) > 200) {
            EditorInput::fail('releaseMedia', 'invalid');
        }
        $versions = [];

        foreach ($input as $row) {
            if (!is_array($row) || array_is_list($row) || [] !== array_diff(array_keys($row), ['id', 'version', 'name']) || !is_string($row['id'] ?? null) || !Uuid::isValid($row['id']) || !is_int($row['version'] ?? null) || $row['version'] < 1 || isset($versions[strtolower($row['id'])])) {
                EditorInput::fail('releaseMedia', 'invalid');
            }
            $versions[strtolower($row['id'])] = $row['version'];
        }

        foreach ($versions as $id => $version) {
            if (!$trusted && !$this->authorization->isGranted('media.publish', $id)) {
                throw new AccessDeniedException();
            }
        }

        return $versions;
    }

    /**
     * The names the request carries for its media: the ones the person was shown (#2596). Asked after {@see input()}.
     *
     * @return array<string,string>
     */
    public function names(mixed $input): array
    {
        return $this->media->requestedNames($input) ?? EditorInput::fail('releaseMedia', 'invalid');
    }

    /**
     * The names a stored plan holds for these media: what the person who scheduled was shown, and nothing newer.
     *
     * @param list<string> $ids
     *
     * @return array<string,string>
     */
    public function planned(mixed $names, array $ids): array
    {
        return $this->media->plannedNames($names, $ids);
    }

    /** @param array<string,?int> $versions
     * @param array<string,list<array<string,string>>> $uses
     * @param array<string,string> $names */
    public function release(array $versions, array $uses, string $actor, bool $scheduled = false, bool $validateOnly = false, array $names = []): void
    {
        $violations = [];

        foreach (array_diff(array_keys($versions), array_keys($uses)) as $id) {
            $violations[] = ['field' => 'releaseMedia.' . $id, 'code' => 'not_referenced'];
        }

        if ([] === $violations) {
            $violations = $this->media->release($versions, $actor, $validateOnly, $scheduled, $names);
        }

        if ([] !== $violations) {
            throw new Rejected(Rejection::Validation, violations: $violations, members: ['references' => $this->describe($uses)['references']]);
        }
    }

    /** @param array<string,list<array<string,string>>> $uses
     * @param list<string> $planned */
    public function ready(array $uses, string $locale, array $planned = []): bool
    {
        $ids = array_values(array_diff(array_keys($uses), $planned));

        return count($ids) === count($this->public->publicImages($ids, $locale));
    }
}
