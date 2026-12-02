// The shared core (one Jint engine) is not thread-safe, and these tests share one instance.
[assembly: Xunit.CollectionBehavior(DisableTestParallelization = true)]
