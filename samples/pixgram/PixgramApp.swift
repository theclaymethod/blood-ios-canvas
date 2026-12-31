import SwiftUI

@main
struct PixgramApp: App {
    @StateObject private var store = AppStore()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(store)
        }
    }
}

enum Brand {
    static let coral = Color(red: 0.91, green: 0.44, blue: 0.32)
    static let violet = Color(red: 0.42, green: 0.31, blue: 0.95)
    static let story = LinearGradient(
        colors: [Color(red: 0.96, green: 0.36, blue: 0.30), Color(red: 0.85, green: 0.24, blue: 0.55), Color(red: 0.50, green: 0.27, blue: 0.86)],
        startPoint: .topLeading,
        endPoint: .bottomTrailing
    )
}

enum Tab: String, CaseIterable {
    case home, explore, create, activity, profile

    var title: String { rawValue.capitalized }

    var icon: String {
        switch self {
        case .home: return "house.fill"
        case .explore: return "magnifyingglass"
        case .create: return "plus.app.fill"
        case .activity: return "heart.fill"
        case .profile: return "person.crop.circle.fill"
        }
    }
}

struct User: Identifiable {
    let id: String
    let name: String
    let bio: String
    var verified = false
}

struct Post: Identifiable {
    let id: Int
    let author: String
    let image: String
    let place: String
    let caption: String
    let likes: Int
    let likedBy: String
}

struct ActivityItem: Identifiable {
    let id: Int
    let user: String
    let kind: String
    let text: String
    let time: String
    var post = 0
}

final class AppStore: ObservableObject {
    @Published var activeTab: Tab = .home
    @Published var likedPosts: [Int] = []
    @Published var bookmarkedPosts: [Int] = []
    @Published var followedUsers: [String] = []
    @Published var activeStory: String?
    @Published var seenStories: [String] = []
    @Published var drafts: [String] = []
    @Published var darkMode = false

    let users: [User] = [
        User(id: "maya.lens", name: "Maya Lindqvist", bio: "Chasing first light", verified: true),
        User(id: "theo.park", name: "Theo Park", bio: "Street and skylines"),
        User(id: "lucia.fern", name: "Lucia Fernandez", bio: "Coastlines on film"),
        User(id: "kai.ocean", name: "Kai Nakamura", bio: "Salt water first"),
        User(id: "nora.wild", name: "Nora Adeyemi", bio: "Trails and tents", verified: true),
    ]

    let posts: [Post] = [
        Post(id: 1, author: "maya.lens", image: "yosemite", place: "Yosemite Valley, California", caption: "Woke up at 4:40 for this and the valley delivered. Fog rolling through the pines until the sun cleared the ridge.", likes: 18421, likedBy: "theo.park"),
        Post(id: 2, author: "theo.park", image: "city", place: "Han River, Seoul", caption: "Ten minutes after sunset the whole river turns copper.", likes: 9204, likedBy: "nora.wild"),
        Post(id: 3, author: "lucia.fern", image: "coast", place: "Praia da Marinha, Portugal", caption: "Two hours of stairs. Worth every one.", likes: 12877, likedBy: "kai.ocean"),
        Post(id: 4, author: "nora.wild", image: "aurora", place: "Abisko, Sweden", caption: "It was minus nineteen and nobody wanted to go inside.", likes: 24310, likedBy: "maya.lens"),
        Post(id: 5, author: "kai.ocean", image: "alpine", place: "Lake Louise, Alberta", caption: "Trading waves for a very still paddle.", likes: 7654, likedBy: "lucia.fern"),
    ]

    let activity: [ActivityItem] = [
        ActivityItem(id: 1, user: "theo.park", kind: "like", text: "liked your photo.", time: "2m", post: 1),
        ActivityItem(id: 2, user: "nora.wild", kind: "follow", text: "started following you.", time: "18m"),
        ActivityItem(id: 3, user: "lucia.fern", kind: "comment", text: "commented: that light is unreal.", time: "1h", post: 3),
        ActivityItem(id: 4, user: "kai.ocean", kind: "follow", text: "started following you.", time: "3h"),
        ActivityItem(id: 5, user: "maya.lens", kind: "like", text: "liked your photo.", time: "5h", post: 5),
        ActivityItem(id: 6, user: "theo.park", kind: "comment", text: "commented: which lens is this?", time: "9h", post: 2),
    ]

    func photo(for id: Int) -> String {
        posts.first(where: { $0.id == id })?.image ?? "forest"
    }

    func avatar(_ handle: String) -> String {
        switch handle {
        case "maya.lens": return "maya"
        case "theo.park": return "theo"
        case "lucia.fern": return "lucia"
        case "kai.ocean": return "kai"
        case "nora.wild": return "nora"
        default: return "you"
        }
    }

    func isLiked(_ id: Int) -> Bool { likedPosts.contains(id) }
    func isBookmarked(_ id: Int) -> Bool { bookmarkedPosts.contains(id) }
    func isFollowing(_ handle: String) -> Bool { followedUsers.contains(handle) }

    func selectTab(_ tab: Tab) {
        activeTab = tab
    }

    func toggleLike(_ id: Int) {
        if likedPosts.contains(id) {
            likedPosts.removeAll { $0 == id }
        } else {
            likedPosts.append(id)
        }
    }

    func toggleBookmark(_ id: Int) {
        if bookmarkedPosts.contains(id) {
            bookmarkedPosts.removeAll { $0 == id }
        } else {
            bookmarkedPosts.append(id)
        }
    }

    func toggleFollow(_ handle: String) {
        if followedUsers.contains(handle) {
            followedUsers.removeAll { $0 == handle }
        } else {
            followedUsers.append(handle)
        }
    }

    func openStory(_ handle: String) {
        activeStory = handle
        if !seenStories.contains(handle) {
            seenStories.append(handle)
        }
    }

    func closeStory() {
        activeStory = nil
    }

    func createPost(_ caption: String) {
        guard !caption.isEmpty else { return }
        drafts.insert(caption, at: 0)
        activeTab = .home
    }

    func toggleDarkMode() {
        darkMode.toggle()
    }
}
