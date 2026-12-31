#!/bin/bash
# The declaration of breaking migrations (#2095): bin/check/breaking-migrations.php finds a migration that removes, renames or narrows something
# and is neither listed nor explained, and it finds nothing in harmless ones. Synthetic migrations, then the ones of this repository.
set -u
. "$(dirname "$0")/lib.sh"
command -v php >/dev/null 2>&1 || { echo 'SKIP: PHP is missing'; finish; }
check() { run php "$T_ROOT/bin/check/breaking-migrations.php" "$tree"; }
fresh() { tree="$T_DIR/$1"; mkdir -p "$tree"/{mariadb,postgresql,sqlite}/{core,project}; }
migration() { # $1 path below the tree, $2 body of up(), $3 body of down(), $4 line above the class
  printf '<?php\n\n%s\nfinal class V extends SchemaMigration\n{\n    /** Please modify it: DROP TABLE in a comment is no statement. */\n    public function up(Schema $schema): void\n    {\n        // SQL: DROP COLUMN x\n        %s\n    }\n\n    public function down(Schema $schema): void\n    {\n        %s\n    }\n}\n' \
    "${4:-}" "$2" "${3:-}" > "$tree/$1"
}
found() { # $1 body of up(), $2 what the check says
  fresh found; migration mariadb/core/Version20270101000000.php "$1"
  check
  assert_rc 1 "found: $2 ($1)"
  assert_contains "$T_ERR" "Version20270101000000.php: $2" 'with the reason'
}
fine() { # $1 body of up(), $2 description, $3 body of down()
  fresh fine; migration mariadb/core/Version20270101000000.php "$1" "${3:-}"
  check
  assert_rc 0 "$2"
}

# ---- what takes something from the previous release ----
found "\$this->addSql('DROP TABLE post');" 'drops a table'
found "\$this->addSql('ALTER TABLE post DROP COLUMN title');" 'drops a column'
found "\$this->addSql('ALTER TABLE post DROP title');" 'drops a column'
found "\$this->addSql('ALTER TABLE post RENAME COLUMN title TO name');" 'renames something'
found "\$this->addSql('ALTER TABLE post MODIFY title VARCHAR(10) NOT NULL');" 'changes a column'
found "\$this->addSql('ALTER TABLE post ALTER COLUMN title TYPE VARCHAR(10)');" 'changes a column'
found "\$this->addSql('ALTER TABLE post ALTER COLUMN title SET NOT NULL');" 'makes a column required'
found "\$this->addSql('ALTER TABLE post ADD a INT NOT NULL DEFAULT 1, ADD b INT NOT NULL');" 'adds a required column without a default'
found "\$this->addSql('CREATE UNIQUE INDEX u ON post (title)');" 'adds a rule to a table that exists'
found "\$this->addSql('ALTER TABLE post ADD CONSTRAINT c CHECK (a > 0)');" 'adds a rule to a table that exists'
found "\$this->addSql('DELETE FROM post');" 'deletes rows'
found "\$schema->edit()->dropTableByUnquotedName('post')->create();" 'drops a table'
found "\$table->dropColumnByUnquotedName('title');" 'drops a column'
found "\$table->modifyColumnByUnquotedName('title', \$shorter);" 'changes a column'
found "\$table->addColumn(Column::editor()->setUnquotedName('b')->setTypeName(Types::INTEGER)->create());" 'adds a required column without a default'
found "\$table->addIndex(Index::editor()->setUnquotedName('u')->setType(IndexType::UNIQUE)->create());" 'adds a rule to a table that exists'

# ---- what does not ----
fine "\$this->addSql('ALTER TABLE post ADD a INT NOT NULL DEFAULT 1');" 'a column with a default'
fine "\$table->addColumn(Column::editor()->setUnquotedName('b')->setNotNull(false)->create())->addColumn(Column::editor()->setUnquotedName('c')->setDefaultValue(0)->create());" 'columns that may be empty or have a default'
fine "\$this->addSql('CREATE TABLE tag (id INT NOT NULL)'); \$this->addSql('CREATE UNIQUE INDEX u ON tag (id)');" 'a new table with a rule of its own'
fine "\$this->addSql('CREATE TEMPORARY TABLE work AS SELECT 1'); \$this->addSql('DROP TABLE work');" 'a table that the migration made for itself'
fine "\$this->addSql('CREATE TABLE tag (id INT)');" 'the way back may drop what it likes' "\$this->addSql('DROP TABLE tag');"
fresh rebuild
migration mariadb/core/Version20270101000000.php "\$this->addSql('ALTER TABLE post ADD a INT DEFAULT NULL');"
migration sqlite/core/Version20270101000000.php "\$this->addSql('DROP TABLE post'); \$this->addSql('ALTER TABLE post__new RENAME TO post');"
check
assert_rc 0 'SQLite rebuilds the table for a change that is harmless on the servers'
migration sqlite/core/Version20270102000000.php "\$this->addSql('DROP TABLE post');"
check
assert_rc 1 'a migration for SQLite alone counts by itself'

# ---- the two answers of the author ----
fresh answers
migration mariadb/core/Version20270101000000.php "\$this->addSql('DROP TABLE post');"
migration postgresql/core/Version20270101000000.php "\$this->addSql('DROP TABLE post');"
check
assert_contains "$T_ERR" 'needs-maintenance.txt' 'the message names the list'
assert_contains "$T_ERR" '// Harmless for the previous release: <reason>' 'and the comment'
printf '# Version20270101000000 is only mentioned\n' > "$tree/needs-maintenance.txt"
check; assert_rc 1 'a comment in the list is no entry'
printf 'Version20270101000000   # drops the posts\n' > "$tree/needs-maintenance.txt"
check; assert_rc 0 'a listed migration is declared'
printf 'Version20270101000000\nVersion20270909000000\n' > "$tree/needs-maintenance.txt"
check; assert_rc 1 'an entry without a migration is a typing error'
assert_contains "$T_ERR" 'names Version20270909000000, which is no migration' 'and named'
rm "$tree/needs-maintenance.txt"
migration mariadb/core/Version20270101000000.php "\$this->addSql('DROP TABLE post');" '' '// Harmless for the previous release: nothing reads this table since v3.1.0.'
check; assert_rc 1 'the reason is needed for every engine'
assert_not_contains "$T_ERR" "$tree/mariadb/" 'the explained file is not named any more'
migration postgresql/core/Version20270101000000.php "\$this->addSql('DROP TABLE post');" '' '// Harmless for the previous release: nothing reads this table since v3.1.0.'
check; assert_rc 0 'a reason in every file is the other answer'
migration postgresql/core/Version20270101000000.php "\$this->addSql('DROP TABLE post');" '' '// Harmless for the previous release: ok'
check; assert_rc 1 'a word is no reason'
fresh project
migration mariadb/project/Version20270101000000.php "\$this->addSql('DROP TABLE post');"
check; assert_rc 1 'the migrations of a project count as well'
printf 'Version20270101000000\n' > "$tree/mariadb/project/needs-maintenance.txt"
check; assert_rc 0 'and have a list of their own'
fresh empty; check; assert_rc 2 'an empty directory is an error and not a success'

# ---- what cannot be read or searched is no migration without a finding ----
unread() { check; assert_rc 2 "$1"; assert_contains "$T_ERR" "breaking-migrations: $2" 'and the message says what'; }
harmless="\$this->addSql('CREATE TABLE tag (id INT)');"
fresh unread-file; migration mariadb/core/Version20270101000000.php "$harmless"; mkdir "$tree/mariadb/core/Version20270102000000.php"
unread 'a migration that cannot be read ends the check' "cannot read $tree/mariadb/core/Version20270102000000.php"
fresh unread-list; migration mariadb/core/Version20270101000000.php "$harmless"; ln -s nowhere "$tree/sqlite/project/needs-maintenance.txt"
unread 'a list that cannot be read as well' "cannot read $tree/sqlite/project/needs-maintenance.txt"
fresh unread-folder; migration mariadb/core/Version20270101000000.php "$harmless"; rmdir "$tree/postgresql/core"; echo x > "$tree/postgresql/core"
unread 'and a folder that cannot be listed' "cannot list $tree/postgresql/core"
fresh search; migration mariadb/core/Version20270101000000.php "\$this->addSql('ALTER TABLE post ADD a INT DEFAULT NULL, $(printf 'x%.0s' $(seq 1 2000)) MODIFY title INT');"
run php -d pcre.jit=0 -d pcre.backtrack_limit=50 "$T_ROOT/bin/check/breaking-migrations.php" "$tree"
assert_rc 2 'a search that PHP gives up is no "not found"'
assert_contains "$T_ERR" 'a pattern failed: Backtrack limit exhausted' 'and is named'

# ---- this repository ----
run php "$T_ROOT/bin/check/breaking-migrations.php"
assert_rc 0 'every migration of this repository is declared or explained'
tree="$T_DIR/copy"; cp -R "$T_ROOT/backend/migrations" "$tree"
for name in $(sed -e 's/#.*//' -e 's/[[:space:]]//g' "$T_ROOT/backend/migrations/needs-maintenance.txt" | grep .); do
  grep -v "^$name" "$T_ROOT/backend/migrations/needs-maintenance.txt" > "$tree/needs-maintenance.txt"
  check; assert_rc 1 "the entry $name cannot be tidied away"
done
assert_contains "$T_ROOT/bin/check/backend-quality.sh" 'backend_lint_step php ../bin/check/breaking-migrations.php || exit $?' 'the quality check of the backend runs it'
assert_contains "$T_ROOT/bin/check/backend-quality.sh" 'DB=sqlite backend_php ../bin/check/breaking-migrations.php || rc=1' 'also the fast one, for changed PHP files'
assert_contains "$T_ROOT/backend/composer.json" '"@php ../bin/check/breaking-migrations.php"' 'and so does composer lint'
finish
