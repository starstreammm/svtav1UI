## Changes since v5.2.0

- **WebUI upgrade:** The standalone WebUI download is no longer published. Use the WebUI included in the manager or AIO image.
- Queue tasks while configured workers are offline or paused. Work starts when an eligible worker becomes available.
- Under **Device → More → Offline**, choose **After current work** to finish active tasks or **Immediately** to requeue unfinished tasks without using a retry.
- Waiting and Translations now update live. Each row shows estimated processing time separately from the expected finish, with a day offset for later dates.
- Video encoding and audio extraction estimates now smooth out short speed fluctuations and account for stalls.
- Select an output or path-mapping folder without waiting for its contents to load.
