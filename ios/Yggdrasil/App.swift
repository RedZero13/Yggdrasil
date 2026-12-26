import UIKit

@main final class App: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        Shields.shared.start()
        Dangers.shared.start()
        return true
    }
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let c = UISceneConfiguration(name: nil, sessionRole: session.role)
        c.delegateClass = Scene.self
        return c
    }
}

final class Scene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var home: Home? { window?.rootViewController as? Home }

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene: scene)
        w.rootViewController = Home()
        window = w
        w.makeKeyAndVisible()
        options.urlContexts.forEach { home?.take($0.url.absoluteString) }
        options.userActivities.compactMap(\.webpageURL).forEach { home?.take($0.absoluteString) }
    }
    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) { contexts.forEach { home?.take($0.url.absoluteString) } }
    func scene(_ scene: UIScene, continue activity: NSUserActivity) { if let u = activity.webpageURL { home?.take(u.absoluteString) } }
    func sceneWillResignActive(_ scene: UIScene) { home?.veil(true) }
    func sceneDidBecomeActive(_ scene: UIScene) { home?.veil(false); home?.tell("here", ["isDefault": true]) }
    func sceneDidEnterBackground(_ scene: UIScene) { home?.away() }
}
