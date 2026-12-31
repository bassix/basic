<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Post;
use App\Core\Media\Application\MediaAdmin;
use App\Core\Media\Presentation\Api\MediaAdminState;
use App\Core\Media\Presentation\Api\MediaBulkState;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

#[Group('critical')]
final class MediaBulkStateTest extends TestCase
{
    public function testDeletePermissionDoesNotExposeMediaMetadataOrUsageLabels(): void
    {
        $admin = self::createStub(MediaAdmin::class);
        $admin->method('change')->willReturn(['id' => 'id', 'version' => 2, 'trashed' => true, 'filename' => 'PRIVATE-1816-FILENAME', 'alt' => ['en' => 'PRIVATE-1816-ALT']]);
        $authorization = self::createStub(AuthorizationCheckerInterface::class);
        $authorization->method('isGranted')->willReturn(false);
        $request = Request::create('/api/admin/media/id/trash', 'POST', server: ['CONTENT_TYPE' => 'application/json'], content: '{"version":1}');
        $result = new MediaAdminState($admin, $authorization)->process(null, new Post(uriTemplate: '/admin/media/{id}/trash'), ['id' => 'id'], ['request' => $request]);
        self::assertSame(['id' => 'id', 'version' => 2, 'trashed' => true], json_decode((string) $result->getContent(), true, flags: JSON_THROW_ON_ERROR));

        $used = self::createStub(MediaAdmin::class);
        $cause = new Rejected(Rejection::InUse, members: ['items' => [['id' => 'hidden', 'type' => 'post', 'label' => 'PRIVATE-1816-USAGE', 'href' => '/private']], 'revision' => str_repeat('a', 64)]);
        $used->method('change')->willThrowException($cause);

        foreach ([new Post(uriTemplate: '/admin/media/{id}/trash'), new Delete()] as $operation) {
            $request = $operation instanceof Delete ? Request::create('/api/admin/media/id?version=1', 'DELETE') : $request;

            try {
                new MediaAdminState($used, $authorization)->process(null, $operation, ['id' => 'id'], ['request' => $request]);
                self::fail('A referenced file must retain its usage confirmation guard.');
            } catch (Rejected $error) {
                self::assertSame(Rejection::InUse, $error->reason);
                self::assertSame($cause, $error->getPrevious());
                self::assertSame(0, $error->retryAfter);
                self::assertSame(['items' => [], 'revision' => str_repeat('a', 64)], $error->members);
            }
        }
    }

    public function testLegacyBulkConfirmationDoesNotRevealUnreadableUsageLabels(): void
    {
        $admin = self::createStub(MediaAdmin::class);
        $cause = new Rejected(Rejection::InUse, members: ['assets' => [['id' => 'id', 'items' => [['id' => 'hidden', 'type' => 'post', 'label' => 'PRIVATE-1816-LEGACY', 'href' => '/hidden']], 'revision' => str_repeat('a', 64)]], 'usageRevision' => str_repeat('b', 64)]);
        $admin->method('bulk')->willThrowException($cause);
        $authorization = self::createStub(AuthorizationCheckerInterface::class);
        $authorization->method('isGranted')->willReturnCallback(static fn (string $permission): bool => 'media.delete' === $permission);
        $request = Request::create('/api/admin/media/bulk', 'POST', server: ['CONTENT_TYPE' => 'application/json'], content: '{"action":"delete"}');

        try {
            new MediaBulkState($admin, $authorization)->process(null, new Post(), context: ['request' => $request]);
            self::fail('The guarded batch must refuse without its confirmation.');
        } catch (Rejected $error) {
            self::assertSame($cause, $error->getPrevious());
            self::assertSame(0, $error->retryAfter);
            self::assertSame([], $error->members['assets'][0]['items'] ?? null);
            self::assertSame(str_repeat('b', 64), $error->members['usageRevision'] ?? null);
            self::assertStringNotContainsString('PRIVATE-1816', json_encode($error->members, JSON_THROW_ON_ERROR));
        }
    }

    public function testPerItemTrashResponseRequiresReadPermissionForMetadata(): void
    {
        $id = '0198a0b0-0000-7000-8000-000000000001';
        $admin = self::createStub(MediaAdmin::class);
        $admin->method('read')->willReturn(['trashed' => false]);
        $admin->method('change')->willReturn(['id' => $id, 'version' => 2, 'trashed' => true, 'filename' => 'PRIVATE-1816-BULK', 'alt' => ['en' => 'PRIVATE-1816-ALT']]);
        $authorization = self::createStub(AuthorizationCheckerInterface::class);
        $authorization->method('isGranted')->willReturnCallback(static fn (string $permission): bool => 'media.delete' === $permission);
        $token = self::createStub(\Symfony\Component\Security\Core\Authentication\Token\TokenInterface::class);
        $token->method('getUserIdentifier')->willReturn('actor');
        $tokens = self::createStub(\Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface::class);
        $tokens->method('getToken')->willReturn($token);
        $bulk = new \App\Core\Media\Application\MediaBulkActions($admin, self::createStub(\App\Core\Media\Application\MediaRelease::class));
        $request = Request::create('/api/admin/media/bulk-trash', 'POST', server: ['CONTENT_TYPE' => 'application/json'], content: json_encode(['items' => [['id' => $id, 'version' => 1]]], JSON_THROW_ON_ERROR));
        $request->attributes->add(['_bulk' => 'trash', '_action' => 'media.delete']);
        $result = new \App\Core\Media\Presentation\Api\MediaBulkItemsState($bulk, $authorization, $tokens)->process(null, new Post(), context: ['request' => $request]);
        $body = json_decode((string) $result->getContent(), true, flags: JSON_THROW_ON_ERROR);
        self::assertSame(['id' => $id, 'version' => 2, 'trashed' => true], $body['results'][0]['item']);
        self::assertStringNotContainsString('PRIVATE-1816', (string) $result->getContent());
    }

    /** @return iterable<array{string, string}> */
    public static function actions(): iterable
    {
        yield ['move', 'media.update'];

        yield ['delete', 'media.delete'];
    }

    #[DataProvider('actions')]
    public function testActionPermissionIsCheckedBeforeResolvingAnyAsset(string $action, string $permission): void
    {
        $admin = $this->createMock(MediaAdmin::class);
        $admin->expects(self::never())->method('bulk');
        $authorization = $this->createMock(AuthorizationCheckerInterface::class);
        $authorization->expects(self::once())->method('isGranted')->with($permission)->willReturn(false);
        $request = Request::create('/api/admin/media/bulk', 'POST', server: ['CONTENT_TYPE' => 'application/json'], content: json_encode(['action' => $action], JSON_THROW_ON_ERROR));
        $this->expectException(AccessDeniedException::class);
        new MediaBulkState($admin, $authorization)->process(null, new Post(), context: ['request' => $request]);
    }
}
