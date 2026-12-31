<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Newsletter\Domain\Segment;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\DocumentWrites;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\ComposedText;
use App\Core\Site\Application\SiteBrand;
use App\Core\Site\Application\SiteBrandReader;
use Psr\Log\LoggerInterface;
use Symfony\Component\Uid\Uuid;

/** Create, edit and copy a campaign (R-30-30, R-30-33, R-30-36). Editorial staff may do all three; sending is another action. */
final readonly class WriteCampaign
{
    public function __construct(
        private Campaigns $campaigns,
        private Transaction $transaction,
        private SiteBrandReader $brand,
        private Clock $clock,
        private LoggerInterface $securityLogger,
        private NewsletterLists $lists,
        private Segments $segments,
        private CampaignImages $images,
        private DocumentWrites $documents,
    ) {
    }

    /** @param array<array-key, mixed> $input */
    public function create(array $input, string $actor): string
    {
        $fields = CampaignContent::normalise(array_diff_key($input, ['target' => 1]), $this->brand()->locales);

        return $this->documents->run(function () use ($input, $fields, $actor): string {
            // Keep the media lock through commit, but reject invalid media before a rollback would close Doctrine's entity manager.
            $this->images->assertPublic($fields['content']);

            return $this->transaction->runWriting(function () use ($input, $fields, $actor): string {
                $target = $this->target($input);
                $campaign = new Campaign(Uuid::v7()->toRfc4122(), $fields['name'], $fields['content'], $actor, $this->clock->now());
                $campaign->edit($fields['name'], $fields['content'], $this->clock->now(), $target);
                $this->campaigns->save($campaign);

                return $campaign->id;
            });
        }, files: false);
    }

    /**
     * An edit of a scheduled campaign unschedules it (R-30-33); a campaign that is sending, paused, sent or cancelled is read-only.
     *
     * @param array<array-key, mixed> $input `version` is the version the editor loaded
     */
    public function update(string $id, array $input, string $actor): string
    {
        return $this->documents->run(fn (): string => $this->transaction->runWriting(function () use ($id, $input, $actor): string {
            $target = $this->target($input);
            $campaign = $this->campaigns->byId($id) ?? throw new Rejected(Rejection::InvalidRequest);

            if (!\is_int($input['version'] ?? null)) {
                throw new Rejected(Rejection::InvalidRequest);
            }

            if ($input['version'] !== $campaign->version()) {
                throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $campaign->version()]);
            }

            $locales = $this->brand()->locales;
            $stored = $campaign->content();
            $versions = $input['content'] ?? [];

            if (!\is_array($versions)) {
                throw new Rejected(Rejection::InvalidRequest);
            }
            $values = new LocalizedValues(new SiteLanguages($locales));
            $input['content'] = $values->map($stored, $versions, 'content');
            $fields = CampaignContent::normalise(array_diff_key($input, ['target' => 1]), [...$locales, ...array_keys($stored)]);
            $this->images->assertPublic(array_intersect_key($fields['content'], array_flip($locales)));

            try {
                $unscheduled = $campaign->edit($fields['name'], $fields['content'], $this->clock->now(), $target);
            } catch (\DomainException $locked) {
                throw new Rejected(Rejection::StateConflict, previous: $locked, violations: [['field' => 'status', 'code' => $locked->getMessage()]]);
            }

            try {
                $this->campaigns->save($campaign);
            } catch (CampaignVersionConflict $conflict) {
                throw new Rejected(Rejection::VersionConflict, previous: $conflict);
            }

            if ($unscheduled) {
                $this->securityLogger->info('Newsletter campaign unscheduled by an edit.', ['event' => 'newsletter_campaign_unscheduled', 'actor' => $actor, 'campaign' => $id]);
            }

            return $campaign->id;
        }), files: false);
    }

    public function duplicate(string $id, string $actor): string
    {
        return $this->documents->run(function () use ($id, $actor): string {
            $source = $this->campaigns->byId($id) ?? throw new Rejected(Rejection::InvalidRequest);
            $copy = $source->duplicate(Uuid::v7()->toRfc4122(), mb_substr(ComposedText::of($source->name()), 0, CampaignContent::NAME_MAX - 7) . ' (copy)', $actor, $this->clock->now());
            $this->campaigns->save($copy);

            return $copy->id;
        }, files: false);
    }

    /**
     * The target of the input: absent leaves it as it is (null); `{lists: [<id>], segmentId: <id>|null}` replaces it. The criteria of a segment are copied, so a later change of the saved filter never moves a campaign.
     *
     * @param array<array-key, mixed> $input
     *
     * @return array{lists: list<string>, segment: array{id: string, name: string, criteria: array<string, string>}|null}|null
     */
    private function target(array $input): ?array
    {
        if (!\array_key_exists('target', $input)) {
            return null;
        }
        $target = $input['target'];

        if (!\is_array($target) || [] !== array_diff(array_keys($target), ['lists', 'segmentId']) || !\is_array($target['lists'] ?? []) || !array_is_list($target['lists'] ?? []) || !\is_string($target['segmentId'] ?? '')) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'target', 'code' => 'invalid']]);
        }

        foreach ($target['lists'] ?? [] as $id) {
            if (!\is_string($id)) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'target.lists', 'code' => 'unknown_list']]);
            }
        }
        $segment = null;

        if ('' !== ($target['segmentId'] ?? '')) {
            $found = $this->segments->byId($target['segmentId']);

            if (!$found instanceof Segment) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'target.segmentId', 'code' => 'unknown_segment']]);
            }
            $segment = ['id' => $found->id, 'name' => $found->name(), 'criteria' => $found->criteria()];
        }
        $ids = array_values(array_unique($target['lists'] ?? []));

        if (isset($segment['criteria']['list'])) {
            $ids[] = $segment['criteria']['list'];
        }
        $ids = array_values(array_unique($ids));
        sort($ids, \SORT_STRING);

        foreach ($ids as $id) {
            if (!$this->lists->byIdForWriting($id) instanceof NewsletterList) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'target.lists', 'code' => 'unknown_list']]);
            }
        }

        return ['lists' => array_values(array_unique($target['lists'] ?? [])), 'segment' => $segment];
    }

    private function brand(): SiteBrand
    {
        return ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');
    }
}
