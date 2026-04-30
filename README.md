# ADB SMS Browser

Local web app for browsing SMS/MMS text exposed by Android content providers over ADB.

## Plan

1. Use ADB as the backend so the phone remains the source of truth.
2. Query `content://sms` for SMS search, recent messages, and thread history.
3. Query `content://mms/part`, `content://mms`, and `content://mms/addr` for MMS text search and thread display where the phone allows it.
4. Run a localhost-only web UI for search, result review, and thread browsing.
5. Initiate outgoing messages by opening a prefilled draft on the phone instead of silently sending.

## Run

```bash
cd /Users/spencerlundgren/adb-sms-browser
npm start
```

Open:

```text
http://127.0.0.1:8787
```

## Features

- Search SMS bodies.
- Search MMS text parts when exposed by the provider.
- Browse collapsed SMS/MMS conversation summaries from `content://mms-sms/conversations?simple=true`.
- Show MMS image attachments exposed through `content://mms/part`.
- Label messages with contact names from `content://com.android.contacts/data/phones`.
- Browse and search contacts in a Contacts tab.
- Create local phone contacts directly from the app after confirmation.
- Edit a contact's local display name and primary phone number directly from the app after confirmation.
- Load messages in the matching `thread_id`.
- View recent SMS messages.
- Open a reply draft on the connected phone.
- Draft messages inline below the selected thread.
- Attach one image to an MMS draft; the app pushes the image to the phone and opens the draft for review.

## Safety And Limits

- The app binds to `127.0.0.1` by default.
- It does not silently send SMS. Compose opens a draft on the phone for review.
- Image drafts are staged under `/sdcard/Download/adb-sms-browser-drafts` on the phone.
- Contact creation and editing write to the phone's local contacts provider after an in-app confirmation.
- Simple edits update the local contact display name and primary phone number; extra phone numbers are preserved but not edited in this UI.
- It does not delete, update, or mark messages read.
- RCS messages may not appear because they are often stored privately by the messaging app.
- MMS image attachments are streamed locally on demand; other attachment types are not displayed yet.
