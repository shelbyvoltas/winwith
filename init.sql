-- Winvest - Database Initialization Script
-- This script runs automatically on first PostgreSQL container startup.
-- Sequelize handles table creation and migration via sync({ alter: true }).

-- Create the database (if not already created by POSTGRES_DB env var)
SELECT 'CREATE DATABASE "winvest_db"'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'winvest_db')\gexec

-- Grant privileges
GRANT ALL PRIVILEGES ON DATABASE "winvest_db" TO postgres;

-- Connect to the winvest_db database
\c "winvest_db"

-- Enable useful extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "citext";

-- Log success
DO $$
BEGIN
    RAISE NOTICE '✅ Winvest database initialized successfully!';
END $$;
