-- CreateTable
CREATE TABLE "sign_in_emails" (
    "id" UUID NOT NULL,
    "sent_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sign_in_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sign_in_emails_sent_at_idx" ON "sign_in_emails"("sent_at");

