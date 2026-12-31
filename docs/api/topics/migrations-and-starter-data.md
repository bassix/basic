# Migrations and starter data

Run migrations explicitly before seeding. Docker: `make migrate` then `make seed`. Native SQLite:

```sh
cd backend
DB=sqlite php bin/console doctrine:migrations:migrate --no-interaction
cd ..
make seed ARGS=--native
```

The native seed wrapper follows `dev-native` conventions and accepts `.env.dist` when `.env` is absent. Seeding invokes only `app:seed`; it neither migrates nor overwrites data (the greeting seeder creates its 32 names only when the list is empty). Additional seeders implement `App\Core\Shared\Application\Seeder`; autoconfiguration tags them `app.seeder`, so a new seeder needs no command change.

Persistence pattern: value objects are embedded, entities own a UUID v7 persisted as a 36-character string, XML mappings use the `.orm.xml` suffix under `<Context>/Infrastructure/Persistence/Mapping`, resources are separate DTOs, providers call application services, which use application ports (`RandomPicker`, `Clock` isolate randomness and time). API metadata scanning covers presentation directories only. The first migration also creates Symfony's Doctrine lock store table `lock_keys` (`key_id` 64, `key_token` 44, integer `key_expiration`).
