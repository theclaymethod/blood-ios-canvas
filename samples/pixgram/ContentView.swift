import SwiftUI

struct ContentView: View {
    @EnvironmentObject var store: AppStore

    var body: some View {
        ZStack(alignment: .bottom) {
            VStack(spacing: 0) {
                switch store.activeTab {
                case .home: HomeView()
                case .explore: ExploreView()
                case .create: CreateView()
                case .activity: ActivityView()
                case .profile: ProfileView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)

            TabBar()

            if let handle = store.activeStory {
                StoryViewer(handle: handle)
            }
        }
        .preferredColorScheme(store.darkMode ? .dark : .light)
    }
}

struct TabBar: View {
    @EnvironmentObject var store: AppStore

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Tab.allCases, id: \.self) { tab in
                TabItem(tab: tab, selected: store.activeTab == tab)
            }
        }
        .padding(4)
        .background(.regularMaterial, in: Capsule())
        .shadow(color: .black.opacity(0.14), radius: 12, y: 4)
        .padding(.horizontal, 20)
        .offset(y: 14)
    }
}

struct TabItem: View {
    @EnvironmentObject var store: AppStore
    let tab: Tab
    let selected: Bool

    var body: some View {
        Button {
            store.selectTab(tab)
        } label: {
            VStack(spacing: 2) {
                Image(systemName: tab.icon)
                    .font(.system(size: 21))
                Text(tab.title)
                    .font(.system(size: 10, weight: .semibold))
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 7)
            .background(selected ? Color.primary.opacity(0.1) : Color.clear)
            .clipShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

struct CreateView: View {
    @EnvironmentObject var store: AppStore
    @State private var caption = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("New post")
                    .font(.title2.bold())
                Spacer()
                Button {
                    store.createPost(caption)
                    caption = ""
                } label: {
                    Text("Share")
                        .font(.subheadline.bold())
                        .foregroundColor(.white)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .background(Brand.violet)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }
            Image("forest")
                .resizable()
                .scaledToFill()
                .frame(height: 320)
                .clipShape(RoundedRectangle(cornerRadius: 16))
            TextField("Write a caption", text: $caption)
                .padding(14)
                .background(Color(.secondarySystemBackground))
                .clipShape(RoundedRectangle(cornerRadius: 12))
            Spacer()
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
    }
}

struct StoryViewer: View {
    @EnvironmentObject var store: AppStore
    let handle: String

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.ignoresSafeArea()
            Image(store.posts.first(where: { $0.author == handle })?.image ?? "dunes")
                .resizable()
                .scaledToFill()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .clipShape(RoundedRectangle(cornerRadius: 12))
            VStack(spacing: 10) {
                Capsule()
                    .fill(Color.white)
                    .frame(height: 3)
                HStack(spacing: 10) {
                    AvatarView(photo: store.avatar(handle), size: 34)
                    Text(handle)
                        .font(.subheadline.bold())
                    Text("2h")
                        .font(.subheadline)
                        .opacity(0.7)
                    Spacer()
                    Button {
                        store.closeStory()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 20, weight: .semibold))
                            .frame(width: 44, height: 44)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Close story")
                }
            }
            .foregroundColor(.white)
            .padding(12)
        }
    }
}
