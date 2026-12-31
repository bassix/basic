<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Media\Application\MediaPublication;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Uid\Uuid;

final readonly class ReleasePublicationMedia
{
    public function __construct(private MediaPublication $media, private AuthorizationCheckerInterface $authorization, private CurrentActor $actor)
    {
    }

    /** Strict, bounded input; authorization follows the bulk release's per-file voter call.
     * @return array<string, int> */
    public function input(mixed $items): array
    {
        if (!is_array($items) || !array_is_list($items) || count($items) > 200) {
            $this->invalid();
        }
        $versions = [];

        foreach ($items as $item) {
            if (!is_array($item) || array_is_list($item) || [] !== array_diff(array_keys($item), ['id', 'version', 'name']) || !is_string($item['id'] ?? null) || !Uuid::isValid($item['id']) || !is_int($item['version'] ?? null) || $item['version'] < 1 || isset($versions[strtolower($item['id'])])) {
                $this->invalid();
            }
            $versions[strtolower($item['id'])] = $item['version'];
        }

        foreach ($versions as $id => $version) {
            if (!$this->authorization->isGranted('media.publish', $id)) {
                throw new AccessDeniedException();
            }
        }

        return $versions;
    }

    /**
     * The names the request carries for its media: the ones the person was shown (#2596). Asked after {@see input()}.
     *
     * @return array<string, string>
     */
    public function names(mixed $items): array
    {
        return $this->media->requestedNames($items) ?? $this->invalid();
    }

    /**
     * The names a stored plan holds for these media: what the person who scheduled was shown, and nothing newer.
     *
     * @param list<string> $ids
     *
     * @return array<string, string>
     */
    public function planned(mixed $names, array $ids): array
    {
        return $this->media->plannedNames($names, $ids);
    }

    /** @param array<string, ?int> $versions
     * @param list<array<string, mixed>> $references
     * @param list<string>|null $referencedIds
     * @param array<string, string> $names
     * @param (\Closure(string): void)|null $onRelease */
    public function apply(array $versions, array $references, bool $validateOnly = false, ?string $actor = null, ?array $referencedIds = null, array $names = [], ?\Closure $onRelease = null): void
    {
        if ([] === $versions) {
            return;
        }
        $violations = [];

        foreach (array_diff(array_keys($versions), $referencedIds ?? array_column($references, 'id')) as $id) {
            $violations[] = ['field' => 'releaseMedia.' . $id, 'code' => 'not_referenced'];
        }

        if ([] === $violations) {
            $violations = $this->media->release($versions, $actor ?? $this->actor->id() ?? throw new AccessDeniedException(), $validateOnly, null !== $actor, $names, $onRelease);
        }

        if ([] !== $violations) {
            throw new Rejected(Rejection::Validation, violations: $violations, members: ['references' => $references]);
        }
    }

    private function invalid(): never
    {
        throw new Rejected(Rejection::Validation, violations: [['field' => 'releaseMedia', 'code' => 'invalid']]);
    }
}
