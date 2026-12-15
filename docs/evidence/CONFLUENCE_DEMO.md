# Publish Gate Review Pack (Confluence): verified result

Recorded 2026-12-15 from the owner's live run on a demo Atlassian site (Jira + Confluence), **development environment**.
Page text and screenshots are not pasted here. Claims are limited to what is listed.

## Prerequisites (as used in the run)
1. The app is installed on Jira and, separately, on Confluence:
   `forge install -e development --product confluence --site <your-site>.atlassian.net` (you run it yourself; it asks to approve the Confluence scopes).
2. A Confluence **space must exist** to publish into. In the run the pack was created in a **new space named "Gate Reviews"**. The Publish step lists the
   spaces the person can see and writes one page into the one they choose.

## Verified
- **Mission Gate > Review Board > "Publish Gate Review Pack"** created a Confluence page in the "Gate Reviews" space.
- The page contained: the mission; the gate (**CLEARED, 100%, 6/6**); and the evidence matrix with Jira links.
- The page was labelled **"SAMPLE DATA - FICTIONAL"** and said **"decision by the review board, not MissionPulse"**.

## Covered by unit tests
Re-publishing to update the same page (unit-tested: one page is created, then updated), publishing a BLOCKED gate, and publishing from a project that is not the sample.

## Decision stays with people
Publishing writes a page; it accepts no evidence and clears no gate. The decision stays with the review board.

Publish Gate Review Pack was also verified on the production environment on 15 Dec 2026 (one demo site, one space): Publish returned "Page created", titled "MissionPulse Gate Review Pack: <mission name>". It needs the app installed in Confluence on the same site and at least one space.
