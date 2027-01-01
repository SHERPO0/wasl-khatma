# Privacy policy — wasl (وصل)

Last updated: 1 January 2027

**wasl** is a personal tool. It publishes its owner's own Quran videos to its owner's own pages: a YouTube channel, a Facebook Page, and Instagram and TikTok accounts. It is not offered to the public and has no other users.

This policy covers both of the tool's connections: the Google project **wasl** and the Meta app **wasl publisher**.

## What it uses
With the owner's permission, and only for the owner's own pages:

- **YouTube Data API** (scope `https://www.googleapis.com/auth/youtube`): upload and schedule the owner's videos on his channel, remove a scheduled one that failed, and read the status and public numbers (views, likes, comments count) of those videos.
- **Facebook Pages API** (`pages_show_list`, `pages_read_engagement`, `pages_manage_posts`): publish and schedule the owner's videos on his Facebook Page, remove a scheduled one that failed, and read the status and public numbers of those videos.

## What it keeps
- The access permissions are stored only as encrypted GitHub Actions secrets.
- The ids, posting times and view counts of the owner's own videos are kept in this repository.
- It collects no personal data about viewers, followers or visitors, and shares or sells no data.

## Removing access
The owner can withdraw the permission at any time:

- YouTube: <https://myaccount.google.com/permissions>
- Facebook: Settings → Apps and websites → *wasl publisher* → Remove

After that the tool can no longer reach the channel or the Page.

## Data deletion
The tool stores no personal data of Facebook, Instagram, TikTok or YouTube users. To ask for the removal of anything you believe concerns you, [open an issue in this repository](https://github.com/SHERPO0/wasl-khatma/issues) with the words "data deletion" in the title and say what it is about. It is removed from the repository, and you get a reply on the same issue, within 30 days.

The tool uses YouTube API Services: [YouTube Terms of Service](https://www.youtube.com/t/terms) · [Google Privacy Policy](https://policies.google.com/privacy). Facebook data is handled under the [Meta Platform Terms](https://developers.facebook.com/terms).

## Contact
Open an issue in [this repository](https://github.com/SHERPO0/wasl-khatma/issues).
