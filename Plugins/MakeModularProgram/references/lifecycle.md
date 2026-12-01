# Module lifecycle

**Install/Add** registers files and descriptor (not execution). **Enable** selects desired state. **Start** validates and acquires runtime resources. **Disable/Stop** rejects new work, drains/cancels, releases subscriptions/threads/handles and reports actual completion. **Remove/Uninstall** unregisters/removes package files without deleting user data. **Delete Data** is a separate explicitly authorized destructive action. **Upgrade** requires compatibility and recoverable config migration.

Separately persist desired state versus actual status. Use states such as NotInstalled, InstalledDisabled, Validating, Starting, Running, Stopping, Stopped, Failed, Blocked and RestartRequired. Serialize concurrent requests; do not report disabled or running until transition is observed. Start prerequisites first and stop dependent consumers first after approval. Native code may remain loaded even after work stops; notify if restart is needed to unload safely.
