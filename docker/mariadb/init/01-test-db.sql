-- Development databases; applied once to an empty data directory.
CREATE DATABASE IF NOT EXISTS basic_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS basic_e2e CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL PRIVILEGES ON basic_test.* TO 'basic'@'%';
GRANT ALL PRIVILEGES ON basic_e2e.* TO 'basic'@'%';
