<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Content\Application\Blocks\BlockCatalog;
use App\Core\Content\Application\Blocks\BlockLanguages;
use App\Core\Content\Domain\Block;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;

/** A set can replace explicitly supplied translations. Other disabled languages belong to storage. */
final readonly class SetLanguages
{
    public function __construct(private SiteLanguages $languages = new SiteLanguages())
    {
    }

    /** @template T
     * @param array<string,T> $stored
     *
     * @return array<string,T> */
    public function protectedValues(array $stored): array
    {
        return array_diff_key($stored, array_flip($this->languages->enabled()));
    }

    /** @param list<Block> $stored
     * @param list<Block> $incoming
     *
     * @return list<Block> */
    public function blocks(BlockCatalog $catalog, array $stored, array $incoming): array
    {
        $old = array_column($stored, null, 'id');

        foreach ($incoming as $index => $block) {
            $previous = $old[$block->id] ?? null;
            unset($old[$block->id]);

            if (!$previous instanceof Block) {
                continue;
            }
            $named = [...$this->languages->enabled(), ...array_keys($block->texts), ...$block->omittedIn];
            $merge = new BlockLanguages(new LocalizedValues(new SiteLanguages($named)));
            $row = $merge->merge($previous, $catalog->get($block->type), $block->toArray(), 'blocks.' . $index);
            $incoming[$index] = new Block(
                $block->id,
                $block->type,
                $block->version,
                $block->shared,
                $row['translations'],
                $row['omittedIn'],
                $block->visibleFrom,
                $block->visibleUntil,
            );
        }

        foreach ($old as $block) {
            $texts = $this->protectedValues($block->texts);

            if ([] !== $texts) {
                $hidden = array_values(array_unique([...$block->omittedIn, ...$this->languages->enabled()]));
                $incoming[] = new Block($block->id, $block->type, $block->version, $block->shared, $texts, $hidden, $block->visibleFrom, $block->visibleUntil);
            }
        }

        return $incoming;
    }

    public function entry(NavigationEntry $entry, ?NavigationEntry $stored): NavigationEntry
    {
        $address = $entry->address;

        if (null !== $address) {
            $address['slugs'] += $this->protectedValues($stored?->address['slugs'] ?? []);
        }

        return new NavigationEntry(
            $entry->id,
            $entry->labels + $this->protectedValues($stored->labels ?? []),
            $entry->targetType,
            $entry->targetValue,
            $entry->visible,
            $entry->newTab,
            $address,
            $entry->access,
            $entry->accessGroups,
            inheritTitle: true,
        );
    }

    public function page(ManagedPage $page, ?ManagedPage $stored): ManagedPage
    {
        return new ManagedPage(
            $page->id,
            $page->ownerId,
            $page->kind,
            $page->labels + $this->protectedValues($stored->labels ?? []),
            $page->slugs + $this->protectedValues($stored->slugs ?? []),
            $page->contentId,
            $page->members,
            $page->listing,
            $page->published,
            $page->version,
            $page->includeSubListings,
        );
    }
}
