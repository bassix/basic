<?php

declare(strict_types=1);

namespace App\Tests\Integration\Blog;

use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostCategory;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermTranslation;
use App\Core\Shared\Domain\FixtureLoad;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use Doctrine\ORM\Tools\SchemaValidator;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** Runs against the selected engine's real migrations, including the scheduled compatibility matrix. */
#[Group('critical')]
final class BlogMappingTest extends KernelTestCase
{
    public function testTrashFlagRoundTripsForPagesAndPostsWithoutChangingPublication(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $posts = [];

        foreach (['page', 'post'] as $kind) {
            foreach ([false, true] as $trashed) {
                $post = new Post(sprintf('019a5ba0-0000-7000-8000-%012d', 177000 + \count($posts)), [], 'published', new \DateTimeImmutable('2026-11-25T12:00:00Z'), kind: $kind, trashed: $trashed);
                $em->persist($post);
                $posts[] = $post;
            }
        }
        $em->flush();
        $em->clear();

        foreach ($posts as $post) {
            $loaded = $em->find(Post::class, $post->id);
            self::assertInstanceOf(Post::class, $loaded);
            self::assertNotSame($post, $loaded);
            self::assertSame($post->trashed, $loaded->trashed);
            self::assertSame($post->kind, $loaded->kind);
            self::assertSame($post->status, $loaded->status);
            self::assertEquals($post->publishedAt, $loaded->publishedAt);
        }
    }

    public function testFixtureLoadCanBePersistedAndHydrated(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $receipt = new FixtureLoad('readonly-fixture-receipt');
        $em->persist($receipt);
        $em->flush();
        $em->clear();

        $loaded = $em->find(FixtureLoad::class, $receipt->id);
        self::assertInstanceOf(FixtureLoad::class, $loaded);
        self::assertNotSame($receipt, $loaded);
        self::assertSame($receipt->id, $loaded->id);
    }

    public function testMigratedTablesMatchTheXmlMappingsAndMediaHasNoForeignKey(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $metadata = [];
        $validator = new SchemaValidator($em);

        foreach ([Post::class, PostTranslation::class, Term::class, TermTranslation::class, PostCategory::class, FixtureLoad::class] as $class) {
            $mapping = $em->getClassMetadata($class);
            self::assertSame([], $validator->validateClass($mapping));
            $metadata[] = $mapping;
        }
        $expected = new SchemaTool($em)->getSchemaFromMetadata($metadata);
        $manager = $em->getConnection()->createSchemaManager();
        $actual = $manager->introspectSchema();
        $comparator = $manager->createComparator();

        foreach ($expected->getTables() as $table) {
            $name = $table->getObjectName()->toString();
            self::assertTrue($actual->hasTable($name));
            self::assertTrue($comparator->compareTables($actual->getTable($name), $table)->isEmpty(), $name);
        }
        $post = $actual->getTable('blog_post');
        self::assertSame('boolean', $post->getColumn('trashed')->getTypeName());
        self::assertTrue($post->getColumn('trashed')->getNotnull());
        self::assertContains($post->getColumn('trashed')->getDefault(), [false, 0, '0']);
        self::assertFalse($post->getColumn('teaser_media_id')->getNotnull());

        foreach ($post->getForeignKeys() as $key) {
            foreach ($key->getReferencingColumnNames() as $column) {
                self::assertNotSame('teaser_media_id', $column->toString());
            }
        }
    }
}
