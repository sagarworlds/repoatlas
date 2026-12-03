using App.Models;
using Xunit;

namespace App.Tests;

public class UserTests
{
    [Fact]
    public void SavesUser()
    {
        var u = new User("test");
        u.Save();
    }
}
