-- CreateTable
CREATE TABLE "email_rate_limits" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "window_start" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "email_rate_limits_pkey" PRIMARY KEY ("key")
);
